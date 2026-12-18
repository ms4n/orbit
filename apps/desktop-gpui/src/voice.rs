// A click opens text, a hold records until release, and a double tap latches.
// Generation checks keep a late transcript out of a new account or recording.
use super::*;
use gpui_component::tooltip::Tooltip;
#[derive(Default)]
pub struct Voice {
    session: Option<audio::Session>,
    busy: bool,
    start: Option<Instant>,
    down: Option<Instant>,
    key: Option<Instant>,
    generation: u64,
    caption: String,
    bubble: Option<String>,
    unsent: bool,
}
impl Voice {
    pub fn reset(&mut self) {
        if let Some(session) = self.session.take() {
            session.cancel()
        }
        *self = Self {
            generation: self.generation + 1,
            ..Default::default()
        };
    }
}
impl Orbit {
    pub fn voice_pending(&mut self) {
        self.voice.unsent = audio::has_unsent(&self.api, &s(&self.data["user"], "email"))
    }
    fn response(&mut self, result: anyhow::Result<Value>, cx: &mut Context<Self>) {
        self.voice.reset();
        self.voice_pending();
        self.voice.bubble = Some(match result {
            Ok(reply) => {
                self.refresh(cx);
                let touched_reports = items(&reply, "actions").iter().any(|a| {
                    matches!(
                        a["type"].as_str(),
                        Some(
                            "report_created"
                                | "report_updated"
                                | "report_page_added"
                                | "report_page_updated"
                                | "report_comment_added"
                                | "team_created"
                                | "team_updated"
                                | "report_project_created"
                                | "report_project_updated"
                        )
                    )
                });
                if touched_reports {
                    self.load_reports(true, cx);
                }
                s(&reply, "reply")
            }
            Err(e) => format!("{e:#}"),
        });
        let generation = self.voice.generation;
        cx.spawn(async move |this, cx| {
            Timer::after(Duration::from_secs(12)).await;
            let _ = this.update(cx, |a, cx| {
                if generation == a.voice.generation {
                    a.voice.bubble = None;
                    cx.notify()
                }
            });
        })
        .detach();
        cx.notify()
    }
    pub fn command(&mut self, text: String, cx: &mut Context<Self>) {
        if self.voice.busy || self.voice.session.is_some() {
            return;
        }
        let api = self.account_api();
        let email = s(&self.data["user"], "email");
        let report_id = self.reports.open.clone().filter(|id| !id.starts_with("local-"));
        let active_team = self.active_team_slug().map(str::to_owned);
        self.voice.reset();
        self.voice.busy = true;
        self.voice.start = Some(Instant::now());
        cx.notify();
        let generation = self.voice.generation;
        let task = cx.background_executor().spawn(async move {
            if text.is_empty() {
                audio::retry(api, email)
            } else {
                audio::command(api, text, report_id, active_team)
            }
        });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |a, cx| {
                if a.voice.generation == generation {
                    a.response(result, cx)
                } else {
                    a.refresh(cx)
                }
            });
        })
        .detach()
    }
    pub(crate) fn listen(&mut self, cx: &mut Context<Self>) {
        if self.voice.busy || self.voice.session.is_some() {
            return;
        }
        self.voice.generation += 1;
        self.voice.start = Some(Instant::now());
        self.voice.bubble = None;
        let generation = self.voice.generation;
        let (send, rx) = async_channel::unbounded();
        self.voice.session = Some(audio::start(
            self.account_api(),
            s(&self.data["user"], "email"),
            send,
        ));
        cx.notify();
        cx.spawn(async move |this, cx| {
            while let Ok(event) = rx.recv().await {
                if !this
                    .update(cx, |a, cx| {
                        if a.voice.generation != generation {
                            return false;
                        }
                        match event {
                            audio::Event::Live(caption) => {
                                a.voice.caption = caption;
                                cx.notify();
                                true
                            }
                            audio::Event::Finished(result) => {
                                a.response(result, cx);
                                false
                            }
                        }
                    })
                    .unwrap_or(false)
                {
                    break;
                }
            }
        })
        .detach()
    }
    fn finish_voice(&mut self, cx: &mut Context<Self>) {
        if let Some(session) = &self.voice.session {
            session.finish();
            self.voice.busy = true;
            self.voice.key = None;
            self.voice.down = None;
            cx.notify()
        }
    }
    fn cancel_voice(&mut self, cx: &mut Context<Self>) {
        self.voice.reset();
        self.voice_pending();
        cx.notify()
    }
    pub fn voice_key(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) -> bool {
        let k = e.keystroke.key.as_str();
        let m = e.keystroke.modifiers;
        if k == "escape" && self.voice.start.is_some() {
            self.cancel_voice(cx);
            return true;
        }
        if m.alt
            || m.platform
            || m.control
            || self.inspector_editing(w, cx)
            || self.views_editing(w, cx)
        {
            return false;
        }
        if self.voice.session.is_some() && (k == "enter" || k == "v") {
            if !e.is_held {
                self.finish_voice(cx)
            }
            return true;
        }
        if k == "v" && !e.is_held && !self.voice.busy {
            self.voice.key = Some(Instant::now());
            self.listen(cx);
            return true;
        }
        false
    }
    pub fn voice_up(&mut self, e: &KeyUpEvent, _: &mut Window, cx: &mut Context<Self>) {
        if e.keystroke.key == "v"
            && self
                .voice
                .key
                .take()
                .is_some_and(|t| t.elapsed() >= Duration::from_millis(350))
        {
            self.finish_voice(cx)
        }
    }
    fn press_orb(&mut self, cx: &mut Context<Self>) {
        if self.voice.busy {
            return;
        }
        if self.voice.session.is_some() {
            self.finish_voice(cx);
            return;
        }
        let now = Instant::now();
        self.voice.down = Some(now);
        cx.spawn(async move |this, cx| {
            Timer::after(Duration::from_millis(180)).await;
            let _ = this.update(cx, |a, cx| {
                if a.voice.down == Some(now) {
                    a.listen(cx)
                }
            });
        })
        .detach()
    }
    pub fn release_orb(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.voice.down.take().is_none() {
            return;
        }
        if self.voice.session.is_some() {
            self.finish_voice(cx);
            return;
        }
        // Focus now so the first keystrokes never reach task shortcuts.
        // The overlay handles a second click over the same orb.
        self.open(Panel::Type, w, cx)
    }
    pub fn voice_dock(&self, w: &mut Window, cx: &Context<Self>) -> Div {
        let p = self.palette(cx);
        let mut dock = col()
            .absolute()
            .bottom(px(20.))
            .left_0()
            .right_0()
            .items_center()
            .gap_2();
        if let Some(msg) = &self.voice.bubble {
            dock = dock.child(
                button("reply", p)
                    .h_auto()
                    .py_2()
                    .px_4()
                    .max_w(px(420.))
                    .bg(p.menu)
                    .shadow_md()
                    .rounded(px(15.))
                    .child(msg.clone())
                    .on_click(cx.listener(|a, _, _, cx| {
                        a.voice.bubble = None;
                        cx.notify()
                    })),
            )
        }
        if self.voice.unsent && self.voice.start.is_none() {
            dock = dock.child(
                row()
                    .p_2()
                    .px_3()
                    .gap_2()
                    .rounded(px(14.))
                    .bg(p.menu)
                    .shadow_md()
                    .child(meta("Unsent voice command", p))
                    .child(
                        primary("retry-clip", p)
                            .child("Retry")
                            .on_click(cx.listener(|a, _, _, cx| a.command(String::new(), cx))),
                    )
                    .child(button("discard", p).child("Discard").on_click(cx.listener(
                        |a, _, _, cx| {
                            audio::discard(&a.api, &s(&a.data["user"], "email"));
                            a.voice_pending();
                            cx.notify()
                        },
                    ))),
            )
        }
        let mut frame = 0;
        if let Some(t) = self.voice.start {
            w.request_animation_frame();
            let secs = t.elapsed().as_secs_f32();
            let period = if self.voice.busy { 0.9 } else { 2.4 };
            frame = (secs / period * 48.) as u32 % 48 + if self.voice.busy { 48 } else { 0 };
            if !self.voice.caption.is_empty() {
                dock = dock.child(
                    meta(self.voice.caption.clone(), p)
                        .p_2()
                        .max_w(px(440.))
                        .rounded(px(12.))
                        .bg(p.surface)
                        .shadow_md(),
                )
            }
            if cx.reduce_motion() {
                frame = 0;
            }
            let status = if self.voice.busy {
                "Working on it…".into()
            } else {
                format!(
                    "{}:{:02}  ·  {}",
                    secs as usize / 60,
                    secs as usize % 60,
                    if self.voice.down.is_some() || self.voice.key.is_some() {
                        "Release to send"
                    } else {
                        "Tap to send"
                    }
                )
            };
            dock = dock.child(
                row()
                    .rounded_full()
                    .pl_3()
                    .pr_1()
                    .gap_1()
                    .bg(p.menu)
                    .shadow_md()
                    .child(meta(status, p))
                    .child(
                        button("cancel-voice", p)
                            .child(icon("X", 13., p.secondary))
                            .on_click(cx.listener(|a, _, _, cx| a.cancel_voice(cx))),
                    ),
            )
        }
        dock.child(
            row()
                .id("orb")
                .size(px(40.))
                .justify_center()
                .rounded_full()
                .cursor_pointer()
                .bg(color("#97CD45"))
                .shadow(vec![BoxShadow {
                    inset: false,
                    color: color("#497E0D").opacity(0.35),
                    offset: point(px(0.), px(6.)),
                    blur_radius: px(14.),
                    spread_radius: px(0.),
                }])
                .tooltip(|w, cx| {
                    Tooltip::new("Hold to talk · Double-click hands-free · Click to type")
                        .build(w, cx)
                })
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|a, _, _, cx| a.press_orb(cx)),
                )
                .child(img(SharedString::from(format!("orbit/orb-{frame}.svg"))).size_full()),
        )
    }
}

// Reuse the original SVG paths. Rasterize just 96 small, cacheable ring poses.
pub fn orb(path: &str) -> Vec<u8> {
    let frame = path
        .trim_start_matches("orbit/orb-")
        .trim_end_matches(".svg")
        .parse::<u32>()
        .unwrap_or(0);
    let source = include_str!("../../web/src/features/assistant/orbit-orb.svg");
    let mut svg = source
        .split("<style>")
        .next()
        .unwrap()
        .replace("1024\" height=\"1024", "96\" height=\"96")
        .replace("0 0 1024 1024", "102 102 820 820");
    svg.push_str(r##"<circle cx="512" cy="512" r="410" fill="url(#orbit-green)"/><g transform="translate(512 512)">"##);
    let phase = (frame % 48) as f32 / 48.;
    if frame < 48 {
        svg += &format!(
            r##"<use href="#orbit-ring" transform="rotate({})"/>"##,
            phase * 360.
        );
    } else {
        for (delay, alpha) in [(0.14, 0.14), (0.09, 0.23), (0.04, 0.37), (0., 1.)] {
            let scale = ((phase - delay) * std::f32::consts::TAU).cos();
            svg += &format!(
                r##"<use href="#orbit-ring" opacity="{alpha}" transform="scale(1 {scale})"/>"##
            )
        }
    }
    svg.push_str("</g></svg>");
    svg.into_bytes()
}
