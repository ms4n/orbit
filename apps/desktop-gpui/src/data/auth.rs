use super::{Api, store::hash};
use anyhow::{Context, Result, bail, ensure};
use reqwest::Url;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    net::{Ipv4Addr, TcpListener},
    sync::atomic::Ordering,
    thread::sleep,
    time::{Duration, Instant},
};
use uuid::Uuid;

impl Api {
    /// Interrupt a pending browser return, including a login still in the
    /// foreground queue when the window was closed.
    pub fn cancel_login(&self) {
        self.shared.login_cancelled.store(true, Ordering::Release);
    }

    fn check_login(&self) -> Result<()> {
        ensure!(
            !self.shared.login_cancelled.swap(false, Ordering::AcqRel),
            "Sign-in cancelled."
        );
        Ok(())
    }

    /// Sign in (or add another account) without borrowing browser cookies. The
    /// verifier stays in memory until the one-time code is exchanged over HTTPS.
    pub fn login(&self) -> Result<Value> {
        self.check_login()?;
        // An older Worker ignores desktop_port and sends the browser to the
        // website. Check the protocol and migration before opening the browser.
        let response = self
            .shared
            .client
            .get(format!("{}/auth/desktop", self.origin()))
            .timeout(Duration::from_secs(5))
            .send()
            .context("Can't reach Orbit for sign-in")?;
        if response.status().as_u16() == 503 {
            bail!("Desktop sign-in isn't configured. Apply the Orbit desktop login migration.");
        }
        ensure!(
            response.status().is_success()
                && response.json::<Value>().unwrap_or_default()["protocol"] == 1,
            "This server needs the Orbit desktop login update. See AUTH.md."
        );
        self.check_login()?;
        let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let port = socket.local_addr()?.port();
        let nonce = Uuid::new_v4().simple().to_string();
        let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let url = format!(
            "{}/auth/google?desktop_port={port}&nonce={nonce}&challenge={}",
            self.origin(),
            hash(&verifier)
        );
        open::that_detached(url).context("Couldn't open the sign-in page in your browser")?;
        self.finish_login(socket, &nonce, &verifier)
    }

    fn finish_login(&self, socket: TcpListener, nonce: &str, verifier: &str) -> Result<Value> {
        socket.set_nonblocking(true)?;
        let deadline = Instant::now() + Duration::from_secs(300);
        while Instant::now() < deadline {
            self.check_login()?;
            match socket.accept() {
                Ok((mut stream, _)) => {
                    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
                    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
                    let Some(code) = callback_code(&stream, nonce) else {
                        let _ = stream
                            .write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                        continue;
                    };
                    self.check_login()?;
                    let outcome = match code {
                        Callback::Cancelled => Err(anyhow::anyhow!("Sign-in cancelled.")),
                        Callback::Code(code) => self.request(
                            "POST",
                            "/auth/desktop",
                            json!({ "code":code, "verifier":verifier }),
                        ),
                    };
                    let text = if outcome.is_ok() {
                        "Signed in to Orbit. You can close this tab and return to the app."
                    } else {
                        "Orbit couldn't finish signing in. Return to the app and try again."
                    };
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                        text.len()
                    );
                    drop(stream);
                    outcome?;
                    let mut api = self.clone();
                    api.account = None;
                    return api.bootstrap();
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => sleep(Duration::from_millis(80)),
                Err(e) => return Err(e.into()),
            }
        }
        bail!("Sign-in timed out. Try again.")
    }
}

#[derive(Debug, PartialEq)]
enum Callback {
    Code(String),
    Cancelled,
}

fn callback_code(request: impl Read, nonce: &str) -> Option<Callback> {
    let mut lines = BufReader::new(request.take(16384)).lines();
    let first = lines.next()?.ok()?;
    let path = first.strip_prefix("GET ")?.split_whitespace().next()?;
    if !path.starts_with("/orbit/callback?") {
        return None;
    }
    // Read through the empty line so closing the socket won't discard unread
    // request headers and reset the browser connection before the response.
    if !lines.any(|line| line.is_ok_and(|s| s.is_empty())) {
        return None;
    }
    let url = Url::parse(&format!("http://127.0.0.1{path}")).ok()?;
    let field = |name: &str| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.into_owned())
    };
    if field("state")? != nonce {
        return None;
    }
    if field("error").as_deref() == Some("cancelled") {
        return Some(Callback::Cancelled);
    }
    let code = field("code")?;
    (code.len() == 64 && code.bytes().all(|ch| ch.is_ascii_hexdigit()))
        .then_some(Callback::Code(code))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_servers_and_cancellation_do_not_wait_for_a_callback() -> Result<()> {
        let root = std::env::temp_dir().join(format!("orbit-auth-{}", Uuid::new_v4()));
        let (origin, requests) = crate::data::tests::server(vec![(404, "", Value::Null)]);
        let api = Api::connect(&origin, root.clone())?;
        assert!(api.login().unwrap_err().to_string().contains("update"));
        assert_eq!(requests.join().unwrap().len(), 1);
        let other = api.clone();
        let cancel = std::thread::spawn(move || {
            sleep(Duration::from_millis(50));
            other.cancel_login();
        });
        let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let started = Instant::now();
        let error = api.finish_login(socket, "abc", "xyz").unwrap_err();
        assert!(error.to_string().contains("cancelled"));
        assert!(started.elapsed() < Duration::from_secs(2));
        cancel.join().unwrap();
        std::fs::remove_dir_all(root)?;
        Ok(())
    }

    #[test]
    fn ignores_unrelated_requests_and_wrong_nonces() {
        let code = "1a".repeat(32);
        let request = format!(
            "GET /orbit/callback?state=xyz&code={code} HTTP/1.1\r\nHost: localhost\r\n\r\n"
        );
        assert_eq!(
            callback_code(request.as_bytes(), "xyz"),
            Some(Callback::Code(code))
        );
        assert!(callback_code(request.as_bytes(), "other").is_none());
        assert!(callback_code(b"GET /favicon.ico HTTP/1.1\r\n\r\n".as_slice(), "xyz").is_none());
    }
}
