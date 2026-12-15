//! The worker accepts 24 kHz mono PCM16 messages, not a WAV stream. Losing
//! this connection never cancels capture. A failed or partial transcript causes
//! the entire clip to be sent to /voice instead.
use super::{Event, capture::RATE};
use crate::data::Api;
use anyhow::{Context, Result, bail, ensure};
use async_channel::Sender;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    io::ErrorKind,
    net::{TcpStream, ToSocketAddrs},
    sync::mpsc::{self, Receiver, SyncSender, TryRecvError},
    thread,
    time::{Duration, Instant},
};
use tungstenite::{Message, WebSocket, client::IntoClientRequest, stream::MaybeTlsStream};

type Socket = WebSocket<MaybeTlsStream<TcpStream>>;
const GRACE: Duration = Duration::from_secs(3);
const MIN_COMMIT: usize = RATE / 10;

enum Packet {
    Samples(Vec<i16>),
    Finish,
}

pub struct Live {
    tx: Option<SyncSender<Packet>>,
    transcript: Receiver<String>,
}

impl Live {
    pub fn start(api: &Api, email: &str, events: Sender<Event>) -> Self {
        let (tx, rx) = mpsc::sync_channel(84); // 10s audio while connecting
        let (done, transcript) = mpsc::channel();
        let origin = api.origin().to_owned();
        let cookie = api.cookie();
        let email = email.to_owned();
        thread::spawn(move || {
            if let Ok(ws) = connect(&origin, &cookie, &email)
                && let Ok(text) = run(ws, rx, events)
            {
                let _ = done.send(text);
            }
        });
        Self {
            tx: Some(tx),
            transcript,
        }
    }
    pub fn push(&mut self, samples: &[i16]) {
        if let Some(tx) = &self.tx
            && tx.try_send(Packet::Samples(samples.to_vec())).is_err()
        {
            self.tx = None;
        }
    }
    pub fn finish(mut self) -> Option<String> {
        self.tx.take()?.try_send(Packet::Finish).ok()?;
        self.transcript.recv_timeout(GRACE).ok()
    }
}

fn connect(origin: &str, cookie: &str, email: &str) -> Result<Socket> {
    let mut request = format!("{}/api/v1/assistant/live", origin.replacen("http", "ws", 1))
        .into_client_request()?;
    request.headers_mut().insert("Cookie", cookie.parse()?);
    request.headers_mut().insert("Origin", origin.parse()?);
    request
        .headers_mut()
        .insert("X-Orbit-Account", email.parse()?);
    let host = request
        .uri()
        .host()
        .context("No voice host")?
        .trim_matches(['[', ']']);
    let port = request
        .uri()
        .port_u16()
        .unwrap_or(if origin.starts_with("https:") {
            443
        } else {
            80
        });
    let stream = (host, port)
        .to_socket_addrs()?
        .find_map(|addr| TcpStream::connect_timeout(&addr, GRACE).ok())
        .context("Couldn't connect to the transcription relay")?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(GRACE))?;
    stream.set_write_timeout(Some(GRACE))?;
    let control = stream.try_clone()?;
    let (ws, _) = tungstenite::client_tls(request, stream)?;
    control.set_read_timeout(Some(Duration::from_millis(25)))?;
    Ok(ws)
}

#[derive(Default)]
struct Segment {
    id: String,
    text: String,
    committed: bool,
    complete: bool,
}

#[derive(Default)]
struct Transcript {
    segments: Vec<Segment>,
    sent: usize,
}

impl Transcript {
    // Final captions may arrive out of order. Keep the first-seen segment
    // order, replacing each partial result rather than appending it twice.
    fn update(&mut self, message: Value) -> Result<()> {
        let kind = message["type"].as_str().unwrap_or_default();
        if matches!(
            kind,
            "error" | "conversation.item.input_audio_transcription.failed"
        ) {
            bail!("Live transcription failed");
        }
        let Some(id) = message["item_id"].as_str() else {
            return Ok(());
        };
        let index = self
            .segments
            .iter()
            .position(|s| s.id == id)
            .unwrap_or_else(|| {
                self.segments.push(Segment {
                    id: id.to_owned(),
                    ..Default::default()
                });
                self.segments.len() - 1
            });
        let part = &mut self.segments[index];
        match kind {
            "input_audio_buffer.committed" => part.committed = true,
            "conversation.item.input_audio_transcription.delta" if !part.complete => {
                part.text
                    .push_str(message["delta"].as_str().unwrap_or_default());
            }
            "conversation.item.input_audio_transcription.completed" => {
                part.text = message["transcript"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned();
                part.complete = true;
            }
            _ => {}
        }
        Ok(())
    }
    fn joined(&self, final_only: bool) -> String {
        self.segments
            .iter()
            .filter(|s| !final_only || s.committed)
            .map(|s| s.text.trim())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
    fn settled(&self) -> bool {
        self.sent > 0
            && self
                .segments
                .iter()
                .filter(|s| s.committed && s.complete)
                .count()
                == self.sent
    }
}

struct Activity {
    samples: usize,
    speech: bool,
    silence: usize,
    noise: f32,
}
impl Default for Activity {
    fn default() -> Self {
        Self {
            samples: 0,
            speech: false,
            silence: 0,
            noise: 0.01,
        }
    }
}
impl Activity {
    fn push(&mut self, pcm: &[i16]) -> bool {
        self.samples += pcm.len();
        let rms = (pcm
            .iter()
            .map(|s| (*s as f32 / 32768.).powi(2))
            .sum::<f32>()
            / pcm.len() as f32)
            .sqrt();
        self.noise = rms.min(self.noise + (rms - self.noise) * 0.02);
        if rms > (self.noise * 3.0).max(0.012) {
            self.speech = true;
            self.silence = 0;
        } else if self.speech {
            self.silence += pcm.len();
        }
        // 1.2 s of silence after speech closes a segment.
        self.silence >= RATE * 12 / 10
    }
    fn commit(&mut self, ws: &mut Socket, text: &mut Transcript) -> Result<()> {
        ws.send(Message::text(r#"{"type":"input_audio_buffer.commit"}"#))?;
        text.sent += 1;
        self.samples = 0;
        self.speech = false;
        self.silence = 0;
        Ok(())
    }
}

fn run(mut ws: Socket, rx: Receiver<Packet>, events: Sender<Event>) -> Result<String> {
    let mut speech = Activity::default();
    let mut text = Transcript::default();
    let mut last = String::new();
    let mut deadline = None;
    loop {
        if deadline.is_none() {
            match rx.try_recv() {
                Ok(Packet::Samples(pcm)) => {
                    let data: Vec<u8> = pcm.iter().flat_map(|s| s.to_le_bytes()).collect();
                    let append =
                        json!({"type":"input_audio_buffer.append","audio":STANDARD.encode(data)});
                    ws.send(Message::text(append.to_string()))?;
                    if speech.push(&pcm) {
                        speech.commit(&mut ws, &mut text)?;
                    }
                }
                Ok(Packet::Finish) => {
                    let tail = text.segments.iter().filter(|s| s.committed).count() == text.sent
                        && text
                            .segments
                            .iter()
                            .any(|s| !s.committed && !s.text.trim().is_empty());
                    if speech.speech || tail || text.sent == 0 {
                        ensure!(speech.samples >= MIN_COMMIT, "Audio tail too short");
                        speech.commit(&mut ws, &mut text)?;
                    }
                    deadline = Some(Instant::now() + GRACE);
                }
                Err(TryRecvError::Disconnected) => bail!("Cancelled"),
                Err(TryRecvError::Empty) => {}
            }
        }
        if let Some(until) = deadline {
            if text.settled() {
                let result = text.joined(true);
                ensure!(!result.is_empty(), "No words recognized");
                let _ = ws.close(None);
                return Ok(result);
            }
            ensure!(Instant::now() < until, "Live transcript timed out");
        }
        match ws.read() {
            Ok(Message::Text(s)) => {
                text.update(serde_json::from_str(&s)?)?;
                let line = text.joined(false);
                if line != last {
                    last = line.clone();
                    let _ = events.try_send(Event::Live(line));
                }
            }
            Ok(Message::Close(_)) => bail!("Transcription ended"),
            Ok(_) => {}
            Err(tungstenite::Error::Io(e))
                if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(e) => return Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::capture::CHUNK;
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn waits_for_all_turns_and_orders_late_finals() -> Result<()> {
        let mut text = Transcript {
            sent: 2,
            ..Default::default()
        };
        for id in ["a", "b"] {
            text.update(json!({"type":"input_audio_buffer.committed","item_id":id}))?;
        }
        text.update(json!({"type":"conversation.item.input_audio_transcription.completed","item_id":"b","transcript":"tasks"}))?;
        assert!(!text.settled());
        text.update(json!({"type":"conversation.item.input_audio_transcription.completed","item_id":"a","transcript":"list"}))?;
        assert!(text.settled());
        assert_eq!(text.joined(true), "list tasks");
        Ok(())
    }

    #[test]
    fn closes_speech_after_a_pause_but_skips_initial_silence() {
        let mut speech = Activity::default();
        for _ in 0..20 {
            assert!(!speech.push(&[0; CHUNK]));
        }
        assert!(!speech.push(&[6000; CHUNK]));
        for _ in 0..9 {
            assert!(!speech.push(&[0; CHUNK]));
        }
        assert!(speech.push(&[0; CHUNK]));
    }

    #[test]
    fn websocket_sends_pcm_and_receives_partial_then_complete_words() -> Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let origin = format!("http://{}", listener.local_addr()?);
        let relay = thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(GRACE)).unwrap();
            let mut socket = tungstenite::accept(stream).unwrap();
            let mut read = || {
                serde_json::from_str::<Value>(socket.read().unwrap().to_text().unwrap()).unwrap()
            };
            let append = read();
            assert_eq!(append["type"], "input_audio_buffer.append");
            assert_eq!(
                STANDARD.decode(append["audio"].as_str().unwrap()).unwrap(),
                vec![1; 2 * CHUNK]
            );
            assert_eq!(read()["type"], "input_audio_buffer.commit");
            for msg in [
                json!({"type":"input_audio_buffer.committed","item_id":"first"}),
                json!({"type":"conversation.item.input_audio_transcription.delta","item_id":"first","delta":"Plan"}),
                json!({"type":"conversation.item.input_audio_transcription.completed","item_id":"first","transcript":"Plan tomorrow"}),
            ] {
                socket.send(Message::text(msg.to_string())).unwrap();
            }
        });
        let socket = connect(&origin, "orbit_session=test", "demo@orbit.test")?;
        let (tx, rx) = mpsc::channel();
        tx.send(Packet::Samples(vec![257; CHUNK])).unwrap();
        tx.send(Packet::Finish).unwrap();
        let (events, observed) = async_channel::unbounded();
        assert_eq!(run(socket, rx, events)?, "Plan tomorrow");
        assert!(matches!(observed.try_recv(),Ok(Event::Live(line)) if line=="Plan"));
        relay.join().unwrap();
        Ok(())
    }
}
