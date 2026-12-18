//! Native voice assistant. The audio device, live relay and assistant request
//! run off the UI thread. The app never needs an AI provider key.
mod capture;
mod live;

use crate::data::Api;
use anyhow::{Context, Result, bail, ensure};
use async_channel::Sender;
use base64::{Engine, engine::general_purpose::STANDARD};
use capture::{CHUNK, MAX_SAMPLES, Microphone, RATE, Resampler, wav};
use live::Live;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
        mpsc::RecvTimeoutError,
    },
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

pub enum Event {
    Live(String),
    Finished(Result<Value>),
}

const RECORDING: u8 = 0;
const FINISH: u8 = 1;
const CANCEL: u8 = 2;

pub struct Session(Arc<AtomicU8>);
impl Session {
    pub fn finish(&self) {
        let _ = self
            .0
            .compare_exchange(RECORDING, FINISH, Ordering::SeqCst, Ordering::SeqCst);
    }
    pub fn cancel(&self) {
        self.0.store(CANCEL, Ordering::SeqCst);
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self
            .0
            .compare_exchange(RECORDING, CANCEL, Ordering::SeqCst, Ordering::SeqCst);
    }
}

pub fn start(api: Api, email: String, events: Sender<Event>) -> Session {
    let flag = Arc::new(AtomicU8::new(RECORDING));
    let handle = Session(flag.clone());
    thread::spawn(move || {
        let result = record(&api.for_account(&email), &email, &flag, &events);
        if flag.load(Ordering::SeqCst) != CANCEL {
            let _ = events.send_blocking(Event::Finished(result));
        }
    });
    handle
}

/// Dictation for a report: up to `seconds` of speech, as a WAV clip, sent on
/// `done` once stopped (nothing is sent when cancelled).
pub fn dictate(seconds: usize, done: Sender<Result<Vec<u8>>>) -> Session {
    let flag = Arc::new(AtomicU8::new(RECORDING));
    let handle = Session(flag.clone());
    thread::spawn(move || {
        let result = (|| {
            let microphone = Microphone::open()?;
            let mut resample = Resampler::new(microphone.rate);
            let mut samples = Vec::new();
            let mut last_audio = Instant::now();
            while flag.load(Ordering::SeqCst) == RECORDING && samples.len() < RATE * seconds {
                ensure!(
                    !microphone.failed.load(Ordering::Relaxed),
                    "The microphone stopped responding. Check the device and try again."
                );
                match microphone.samples.recv_timeout(Duration::from_millis(20)) {
                    Ok(data) => {
                        last_audio = Instant::now();
                        resample.push(&data, &mut samples)
                    }
                    Err(RecvTimeoutError::Timeout) => ensure!(
                        last_audio.elapsed() < Duration::from_secs(4),
                        "No microphone input. Check microphone access in System Settings."
                    ),
                    Err(RecvTimeoutError::Disconnected) => bail!("The microphone disconnected."),
                }
            }
            ensure!(samples.len() >= RATE / 5, "Didn't catch that. Try again.");
            Ok(wav(&samples))
        })();
        if flag.load(Ordering::SeqCst) != CANCEL {
            let _ = done.send_blocking(result);
        }
    });
    handle
}

fn record(api: &Api, email: &str, flag: &AtomicU8, events: &Sender<Event>) -> Result<Value> {
    ensure!(!email.is_empty(), "Sign in to use the assistant");
    let microphone = Microphone::open()?;
    let mut resample = Resampler::new(microphone.rate);
    let mut relay = Live::start(api, email, events.clone());
    let mut samples = Vec::with_capacity(MAX_SAMPLES);
    let mut sent = 0;
    let start = Instant::now();
    let mut last_audio = start;
    while flag.load(Ordering::SeqCst) == RECORDING
        && samples.len() < MAX_SAMPLES
        && start.elapsed() < Duration::from_secs(60)
    {
        ensure!(
            !microphone.failed.load(Ordering::Relaxed),
            "The microphone stopped responding. Check the device and try again."
        );
        match microphone.samples.recv_timeout(Duration::from_millis(20)) {
            Ok(data) => {
                last_audio = Instant::now();
                resample.push(&data, &mut samples);
                samples.truncate(MAX_SAMPLES);
                while sent + CHUNK <= samples.len() {
                    relay.push(&samples[sent..sent + CHUNK]);
                    sent += CHUNK;
                }
            }
            Err(RecvTimeoutError::Timeout) => ensure!(
                last_audio.elapsed() < Duration::from_secs(4),
                "No microphone input. Check microphone access in System Settings."
            ),
            Err(RecvTimeoutError::Disconnected) => bail!("The microphone disconnected."),
        }
    }
    drop(microphone);
    ensure!(flag.load(Ordering::SeqCst) != CANCEL, "Cancelled");
    ensure!(
        samples.len() >= RATE / 5,
        "Didn't catch that. Hold a little longer."
    );
    if sent < samples.len() {
        relay.push(&samples[sent..]);
    }

    // Save before waiting for the last words, so a failed request or restart
    // leaves a recoverable clip. Retry the exact same route and key on failure.
    let mut clip = Clip::new(&samples);
    clip.save(api, email)?;
    if let Some(text) = relay.finish() {
        clip.transcript = Some(text);
        clip.save(api, email)?;
    }
    if flag.load(Ordering::SeqCst) == CANCEL {
        api.recording_store(email).remove(&clip.id)?;
        bail!("Cancelled");
    }
    clip.send(api, email)
}

fn send_text(
    api: &Api,
    text: &str,
    key: &str,
    report_id: Option<&str>,
    active_team: Option<&str>,
) -> Result<Value> {
    let input = text.trim();
    ensure!(!input.is_empty(), "Type a command.");
    let mut body = json!({
        "text":input, "today":chrono::Local::now().date_naive().to_string(),
        "timezone":iana_time_zone::get_timezone().unwrap_or_else(|_|"UTC".into()),
    });
    if let Some(rid) = report_id.filter(|v| !v.is_empty()) {
        body["reportId"] = json!(rid);
    }
    if let Some(team) = active_team.filter(|v| !v.is_empty()) {
        body["activeTeam"] = json!(team);
    }
    api.assistant(body, key)
}

pub fn command(
    api: Api,
    text: String,
    report_id: Option<String>,
    active_team: Option<String>,
) -> Result<Value> {
    send_text(
        &api,
        &text,
        &Uuid::new_v4().to_string(),
        report_id.as_deref(),
        active_team.as_deref(),
    )
}

// A single atomically replaced file binds the WAV and optional final text to
// the same key. The folder is already scoped to both server and account.
#[derive(Serialize, Deserialize)]
struct Clip {
    id: String,
    audio: String,
    transcript: Option<String>,
}

impl Clip {
    fn new(samples: &[i16]) -> Self {
        Self {
            id: format!(
                "{}-{}",
                chrono::Utc::now().timestamp_millis(),
                Uuid::new_v4()
            ),
            audio: STANDARD.encode(wav(samples)),
            transcript: None,
        }
    }
    fn save(&self, api: &Api, email: &str) -> Result<()> {
        api.recording_store(email)
            .save(&self.id, self)
            .context("Could not save this recording")?;
        let _ = pending(api, email);
        Ok(())
    }
    fn send(&self, api: &Api, email: &str) -> Result<Value> {
        let api = api.for_account(email);
        let result = match &self.transcript {
            Some(text) => send_text(&api, text, &format!("live:{}", self.id), None, None)?,
            None => api.voice(
                STANDARD.decode(&self.audio)?,
                &format!("voice:{}", self.id),
                &iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".into()),
            )?,
        };
        api.recording_store(email).remove(&self.id)?;
        Ok(result)
    }
}

// Match web retention. The newest ten unsent clips remain for seven days.
fn pending(api: &Api, email: &str) -> Result<Vec<String>> {
    if email.is_empty() {
        return Ok(vec![]);
    }
    let store = api.recording_store(email);
    let mut files = store.list()?;
    files.sort_unstable_by(|a, b| b.cmp(a));
    let cutoff = chrono::Utc::now().timestamp_millis() - 7 * 86_400_000;
    let mut clips = vec![];
    for name in files {
        let Some((time, id)) = name.split_once('-') else {
            continue;
        };
        let Ok(ms) = time.parse::<i64>() else {
            continue;
        };
        if Uuid::parse_str(id).is_err() {
            continue;
        }
        if ms < cutoff || clips.len() >= 10 {
            store.remove(&name)?;
        } else {
            clips.push(name);
        }
    }
    Ok(clips)
}

pub fn has_unsent(api: &Api, email: &str) -> bool {
    pending(api, email).is_ok_and(|files| !files.is_empty())
}

pub fn retry(api: Api, email: String) -> Result<Value> {
    let files = pending(&api, &email)?;
    let id = files.first().context("No pending voice command")?;
    let clip: Clip = api
        .recording_store(&email)
        .read::<Option<Clip>>(id)?
        .context("Recording not found")?;
    ensure!(clip.id == *id, "Invalid recording");
    clip.send(&api, &email)
}

pub fn discard(api: &Api, email: &str) {
    if let Ok(files) = pending(api, email)
        && let Some(id) = files.first()
    {
        let _ = api.recording_store(email).remove(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clips_remain_isolated_across_restart_and_expire() -> Result<()> {
        let root = std::env::temp_dir().join(format!("orbit-audio-{}", Uuid::new_v4()));
        let email = "first@orbit.test";
        let url = "http://localhost:8787";
        let api = Api::connect(url, root.clone())?;
        let clip = Clip::new(&[0, 1, -1]);
        clip.save(&api, email)?;
        let mut stale = Clip::new(&[1]);
        stale.id = format!("1000-{}", Uuid::new_v4());
        stale.save(&api, email)?;
        drop(api);
        let api = Api::connect(url, root.clone())?;
        assert!(!has_unsent(&api, "second@orbit.test"));
        assert_eq!(pending(&api, email)?, vec![clip.id]);
        assert!(retry(api.clone(), email.to_owned()).is_err()); // no active session
        assert!(has_unsent(&api, email));
        discard(&api, email);
        assert!(!has_unsent(&api, email));
        std::fs::remove_dir_all(root)?;
        Ok(())
    }
    #[test]
    fn retry_preserves_the_route_and_idempotency_key_after_restart() -> Result<()> {
        let email = "owner@orbit.test";
        for transcript in [None, Some("Plan tomorrow".to_string())] {
            let root = std::env::temp_dir().join(format!("orbit-audio-{}", Uuid::new_v4()));
            let (origin, requests) = crate::data::tests::server(vec![
                (
                    200,
                    "Set-Cookie: orbit_session=test; Path=/\r\n",
                    json!({"user":{"email":email}, "tasks":[]}),
                ),
                (503, "", json!({"error":"Offline"})),
                (200, "", json!({"reply":"Done"})),
            ]);
            let api = Api::connect(&origin, root.clone())?;
            api.bootstrap()?;
            let mut clip = Clip::new(&[1, 2, 3, 4]);
            clip.transcript = transcript;
            clip.save(&api, email)?;
            assert!(clip.send(&api, email).is_err());
            drop(api);
            let api = Api::connect(&origin, root.clone())?;
            assert_eq!(retry(api.clone(), email.to_owned())?["reply"], "Done");
            assert!(!has_unsent(&api, email));
            let requests = requests.join().unwrap();
            for request in &requests[1..] {
                assert!(request.contains("x-orbit-account: owner@orbit.test"));
                if clip.transcript.is_some() {
                    assert!(request.starts_with("POST /api/v1/assistant/command "));
                    assert!(request.contains("Plan tomorrow"));
                    assert!(request.contains(&format!("x-idempotency-key: live:{}", clip.id)));
                } else {
                    assert!(request.starts_with("POST /api/v1/assistant/voice "));
                    assert!(request.contains("RIFF") && request.contains("WAVEfmt "));
                    assert!(request.contains(&format!("x-idempotency-key: voice:{}", clip.id)));
                }
            }
            std::fs::remove_dir_all(root)?;
        }
        Ok(())
    }
    #[test]
    fn dropping_after_finish_does_not_abort_submission() {
        let state = Arc::new(AtomicU8::new(RECORDING));
        let session = Session(state.clone());
        session.finish();
        drop(session);
        assert_eq!(state.load(Ordering::SeqCst), FINISH);
        state.store(RECORDING, Ordering::SeqCst);
        drop(Session(state.clone()));
        assert_eq!(state.load(Ordering::SeqCst), CANCEL);
    }
}
