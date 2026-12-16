//! Blocking Orbit client. Call from a background task. Clones share their HTTP
//! pool and serialize write/replay with account changes. API payloads retain the
//! Worker's JSON shape so a newer server can add fields without a client update.
mod auth;
mod store;
mod sync;

pub(crate) use sync::{next_sort_order, page_target, project_page, project_write};

use anyhow::{Context, Result, ensure};
use reqwest::{
    Method, Url,
    blocking::{Client, RequestBuilder, Response, multipart},
    header::{COOKIE, ORIGIN},
};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::AtomicBool},
    time::Duration,
};
use store::{Session, Store};
use uuid::Uuid;

#[derive(Clone)]
pub struct Api {
    shared: Arc<Shared>,
    account: Option<String>,
}

struct Shared {
    client: Client,
    origin: String,
    store: Store,
    session: Mutex<Session>,
    changes: Mutex<()>,
    drafts: Mutex<()>,
    login_cancelled: AtomicBool,
}

#[derive(Debug)]
struct HttpError(u16, String);

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.1, self.0)
    }
}
impl std::error::Error for HttpError {}

pub(crate) fn status(error: &anyhow::Error) -> Option<u16> {
    error.downcast_ref::<HttpError>().map(|e| e.0)
}

fn transient(error: &anyhow::Error) -> bool {
    matches!(status(error), Some(408 | 429 | 500..=599))
        || error
            .downcast_ref::<reqwest::Error>()
            .is_some_and(|e| e.is_connect() || e.is_timeout() || e.is_body() || e.is_request())
}

fn check(response: Response) -> Result<Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status();
    let error = response.json::<Value>().unwrap_or_default();
    let message = error["error"]
        .as_str()
        .or_else(|| error["error"]["issues"][0]["message"].as_str())
        .or_else(|| status.canonical_reason())
        .unwrap_or("Orbit request failed");
    Err(HttpError(status.as_u16(), message.to_owned()).into())
}

impl Api {
    pub fn new() -> Result<Self> {
        let origin = std::env::var("ORBIT_URL")
            .unwrap_or_else(|_| "https://orbit.liwip.com".to_owned());
        let dir = directories::ProjectDirs::from("app", "Orbit", "Orbit")
            .context("Can't locate Orbit's data directory")?;
        Self::connect(&origin, dir.data_local_dir().join("native"))
    }

    pub(crate) fn connect(origin: &str, root: PathBuf) -> Result<Self> {
        let url = Url::parse(origin).context("Invalid ORBIT_URL")?;
        ensure!(
            url.host().is_some()
                && url.username().is_empty()
                && url.password().is_none()
                && url.path() == "/"
                && url.query().is_none()
                && url.fragment().is_none()
                && (url.scheme() == "https"
                    || (url.scheme() == "http"
                        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))),
            "ORBIT_URL must be an HTTPS origin or local development server"
        );
        let origin = url.origin().ascii_serialization();
        let store = Store::new(root, &origin)?;
        let session = Mutex::new(store.read("session")?);
        let client = Client::builder()
            .user_agent(concat!("OrbitDesktop/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(5))
            .build()?;
        Ok(Self {
            shared: Arc::new(Shared {
                client,
                origin,
                store,
                session,
                changes: Mutex::new(()),
                drafts: Mutex::new(()),
                login_cancelled: AtomicBool::new(false),
            }),
            account: None,
        })
    }

    pub fn origin(&self) -> &str {
        &self.shared.origin
    }

    pub fn cookie(&self) -> String {
        self.shared.session.lock().unwrap().cookie.clone()
    }

    /// Pin background work to the account that was visible when it was started.
    pub fn for_account(&self, email: &str) -> Self {
        Self {
            shared: self.shared.clone(),
            account: Some(email.trim().to_lowercase()).filter(|s| !s.is_empty()),
        }
    }

    fn active(&self) -> Result<String> {
        Ok(self.current_session()?.email)
    }

    fn current_session(&self) -> Result<Session> {
        let session = self.shared.session.lock().unwrap().clone();
        ensure!(
            self.account
                .as_ref()
                .is_none_or(|expected| expected == &session.email),
            "The active account changed. Reload to continue."
        );
        Ok(session)
    }

    fn builder(&self, method: &str, path: &str) -> Result<RequestBuilder> {
        ensure!(
            path.starts_with("/api/v1/")
                || path.starts_with("/api/public/")
                || path.starts_with("/auth/"),
            "Expected a relative Orbit API path"
        );
        // Take the identity and cookie together. An account switch cannot pair
        // a new session with a stale background attachment or voice request.
        let Session { email, cookie } = self.current_session()?;
        let mut request = self
            .shared
            .client
            .request(
                Method::from_bytes(method.as_bytes())?,
                format!("{}{path}", self.origin()),
            )
            .header(ORIGIN, self.origin());
        if !cookie.is_empty() {
            request = request.header(COOKIE, cookie);
        }
        if !email.is_empty() && path.starts_with("/api/") {
            request = request.header("X-Orbit-Account", email);
        }
        if path.starts_with("/api/v1/assistant/") {
            request = request.timeout(Duration::from_secs(120));
        }
        Ok(request)
    }

    // Caller holds changes across send and the cookie + account update.
    fn send_json(&self, request: RequestBuilder, path: &str) -> Result<Value> {
        let response = request.send()?;
        let cookie = response
            .cookies()
            .find(|c| c.name() == "orbit_session")
            .map(|c| {
                if c.value().is_empty() || c.max_age().is_some_and(|age| age.is_zero()) {
                    String::new()
                } else {
                    format!("orbit_session={}", c.value())
                }
            });
        let result =
            check(response).and_then(|res| res.json::<Value>().context("Invalid Orbit response"));
        let mut session = self.shared.session.lock().unwrap();
        let mut next = session.clone();
        if let Some(cookie) = cookie {
            next.cookie = cookie;
        }
        if (path.starts_with("/auth/") || path == "/api/v1/bootstrap")
            && let Ok(body) = &result
        {
            next.email = body["user"]["email"]
                .as_str()
                .unwrap_or_default()
                .to_lowercase();
        }
        if result.as_ref().is_err_and(|e| status(e) == Some(401)) && path != "/auth/desktop" {
            next = Session::default();
        }
        if path == "/api/v1/bootstrap"
            && result
                .as_ref()
                .is_err_and(|e| matches!(status(e), Some(403 | 412)))
        {
            // The Worker removed this account or replaced its active session.
            // Fence pending writes and offline fallback until identity is known.
            next.email.clear();
        }
        if next != *session {
            self.shared.store.save("session", &next)?;
            *session = next;
        }
        result
    }

    fn json(&self, method: &str, path: &str, body: &Value, key: &str) -> Result<Value> {
        let mut req = self.builder(method, path)?;
        if method != "GET" {
            if !key.is_empty() {
                req = req.header("X-Idempotency-Key", key);
            }
            if !body.is_null() {
                req = req.json(body);
            }
        }
        self.send_json(req, path)
    }

    pub fn request(&self, method: &str, path: &str, body: Value) -> Result<Value> {
        self.request_keyed(method, path, body, None)
    }

    /// A write with the key the app chose, so a task it already shows as
    /// `local-<key>` is the one the outbox sends and maps.
    pub fn request_keyed(&self, method: &str, path: &str, body: Value, key: Option<String>) -> Result<Value> {
        let _guard = self.shared.changes.lock().unwrap();
        let email = self.active()?;
        let key = key.unwrap_or_else(|| Uuid::now_v7().to_string());
        if method != "GET" && (path == "/api/v1/tasks" || path.starts_with("/api/v1/tasks/")) {
            ensure!(!email.is_empty(), "Sign in to change tasks");
            return self.mutate(&email, method, path, body, key);
        }
        // Token creation returns plaintext once. Do not persist it through
        // the server's idempotency cache or any local mutation log.
        let key = if path.starts_with("/api/v1/tokens") || path.starts_with("/auth/") {
            ""
        } else {
            &key
        };
        let data = self.json(method, path, &body, key)?;
        if path == "/auth/logout" {
            if body["all"] == true {
                self.shared.store.clear_snapshots()?;
            } else if !email.is_empty() {
                self.shared.store.clear_snapshot(&email)?;
            }
        }
        Ok(data)
    }

    pub fn download(&self, path: &str) -> Result<Vec<u8>> {
        let path = path.strip_prefix(self.origin()).unwrap_or(path);
        let response = check(self.builder("GET", path)?.send()?)?;
        Ok(response.bytes()?.to_vec())
    }

    pub fn upload(&self, path: &Path) -> Result<Value> {
        ensure!(
            path.metadata()?.len() <= 25 * 1024 * 1024,
            "Files can be up to 25 MB."
        );
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("attachment");
        let mime = mime_guess::from_path(path).first_or_octet_stream();
        self.upload_bytes(name, std::fs::read(path)?, mime.as_ref())
    }

    pub fn upload_bytes(&self, name: &str, bytes: Vec<u8>, mime: &str) -> Result<Value> {
        ensure!(bytes.len() <= 25 * 1024 * 1024, "Files can be up to 25 MB.");
        let file = multipart::Part::bytes(bytes)
            .file_name(name.to_owned())
            .mime_str(mime)?;
        let form = multipart::Form::new().part("file", file);
        let response = self
            .builder("POST", "/api/v1/attachments")?
            .multipart(form)
            .send()?;
        Ok(check(response)?.json()?)
    }

    pub(crate) fn recording_store(&self, email: &str) -> Store {
        self.shared.store.voice(email)
    }

    // The command may take a minute. Keep task writes independent of the
    // assistant while preserving the recording's stable idempotency key.
    pub(crate) fn assistant(&self, body: Value, key: &str) -> Result<Value> {
        let response = self
            .builder("POST", "/api/v1/assistant/command")?
            .header("X-Idempotency-Key", key)
            .json(&body)
            .send()?;
        Ok(check(response)?.json()?)
    }

    /// Speech to text for a report's description; runs no command.
    pub fn transcribe_report(&self, wav: Vec<u8>) -> Result<String> {
        ensure!(wav.len() <= 10 * 1024 * 1024, "That recording is too long.");
        let audio = multipart::Part::bytes(wav)
            .file_name("report.wav")
            .mime_str("audio/wav")?;
        let form = multipart::Form::new().part("audio", audio);
        let response = self
            .builder("POST", "/api/v1/reports/transcribe")?
            .multipart(form)
            .send()?;
        let value: Value = check(response)?.json()?;
        Ok(value["text"].as_str().unwrap_or_default().trim().to_string())
    }

    pub fn voice(&self, wav: Vec<u8>, key: &str, timezone: &str) -> Result<Value> {
        ensure!(wav.len() <= 10 * 1024 * 1024, "That recording is too long.");
        let audio = multipart::Part::bytes(wav)
            .file_name("command.wav")
            .mime_str("audio/wav")?;
        let form = multipart::Form::new()
            .part("audio", audio)
            .text("today", chrono::Local::now().date_naive().to_string())
            .text("timezone", timezone.to_owned());
        let response = self
            .builder("POST", "/api/v1/assistant/voice")?
            .header("X-Idempotency-Key", key)
            .multipart(form)
            .send()?;
        Ok(check(response)?.json()?)
    }
}

impl Api {
    fn draft_name(&self, key: &str) -> Result<String> {
        let email = self.active()?;
        ensure!(!email.is_empty(), "No active account");
        let assigned = if key.starts_with("local-") {
            self.assigned_task(&email, key)?
        } else {
            None
        };
        Ok(Store::draft(&email, assigned.as_deref().unwrap_or(key)))
    }

    pub fn save_draft(&self, key: &str, value: &Value) -> Result<()> {
        let _draft = self.shared.drafts.lock().unwrap();
        let name = self.draft_name(key)?;
        if value.is_null() {
            self.shared.store.remove(&name)
        } else {
            self.shared.store.save(&name, value)
        }
    }

    pub fn draft(&self, key: &str) -> Result<Value> {
        let _draft = self.shared.drafts.lock().unwrap();
        self.shared.store.read(&self.draft_name(key)?)
    }
}

#[cfg(test)]
pub(crate) mod tests;
