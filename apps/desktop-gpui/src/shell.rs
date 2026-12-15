use super::*;
impl Orbit {
    pub fn toggle_sidebar(&mut self, cx: &mut Context<Self>) {
        self.sidebar_collapsed = !self.sidebar_collapsed;
        self.prefs["collapsed"] = json!(self.sidebar_collapsed);
        self.sidebar_start = Some(Instant::now());
        self.save_prefs();
        cx.notify()
    }
    fn signin(&self, p: Palette, cx: &Context<Self>) -> Div {
        col().size_full().items_center().justify_center().child(
            col().items_center().w(px(360.)).gap(px(20.)).p(px(28.)).rounded(px(16.)).border_1().border_color(p.border).bg(p.elevated).shadow_lg()
            .child(img("orbit/logo.png").size(px(44.)))
            .child(div().text_size(px(22.)).font_weight(FontWeight::SEMIBOLD).child("Orbit"))
            .child(meta(if !self.ready{"Opening your workspace…"}else if self.auth_pending{"Continue in your browser to finish signing in."}else{"Personal Task OS. Sign in with your allowlisted Google account to continue."},p).text_center())
            .when(self.logging_in,|d|d.child(button("cancel-login",p).child("Cancel sign-in").on_click(cx.listener(|a,_,_,_|a.api.cancel_login()))))
            .when(self.ready&&!self.auth_pending,|d|d.child(primary("login",p).w_full().h(px(38.)).text_size(px(14.)).child("Continue with Google").on_click(cx.listener(|a,_,_,cx|a.login(cx))))
                .child(button("retry",p).text_color(p.secondary).child("Retry connection").on_click(cx.listener(|a,_,_,cx|a.refresh(cx)))))
        )
    }
    fn banner(&self, p: Palette, cx: &Context<Self>) -> Div {
        let conflict = &self.data["_conflict"];
        let count = self.data["_queued"].as_u64().unwrap_or_default();
        let mut b = row()
            .flex_none()
            .justify_center()
            .gap_2()
            .text_size(px(12.))
            .text_color(p.secondary);
        if conflict.is_object() {
            b = b.child(icon("AlertTriangle", 15., p.orange));
            if conflict["canOverwrite"] == true
                && conflict["remote"].is_object()
                && conflict["body"].get("description").is_some()
            {
                return b.child("This note also changed on another device.").child(
                    button("compare-notes", p)
                        .text_color(p.text)
                        .child("Compare versions")
                        .on_click(cx.listener(|a, _, w, cx| a.open(Panel::Conflict, w, cx))),
                );
            }
            b = b
                .child(s(conflict, "message"))
                .child(
                    button("reload", p)
                        .child("Use server copy")
                        .on_click(cx.listener(|a, _, _, cx| a.enqueue(Job::Resolve(false), cx))),
                )
                .when(conflict["canOverwrite"] == true, |d| {
                    d.child(
                        button("force", p)
                            .text_color(p.red)
                            .child("Keep my edit")
                            .on_click(cx.listener(|a, _, _, cx| a.enqueue(Job::Resolve(true), cx))),
                    )
                })
        } else if self.auth_pending {
            b = b
                .h(px(28.))
                .child(if self.logging_in {
                    "Finish signing in through your browser…"
                } else {
                    "Switching accounts…"
                })
                .when(self.logging_in, |d| {
                    d.child(
                        button("cancel-login", p)
                            .child("Cancel")
                            .on_click(cx.listener(|a, _, _, _| a.api.cancel_login())),
                    )
                })
        } else if self.data["_offline"] == true || count > 0 {
            let state = if self.data["_offline"] == true {
                "Offline"
            } else {
                "Sync pending"
            };
            let message = match count {
                0 => format!("{state} · Changes will sync when connected"),
                1 => format!("{state} · 1 pending change"),
                _ => format!("{state} · {count} pending changes"),
            };
            b = b
                .child(icon("WifiOff", 14., p.orange))
                .child(message)
                .child(
                    button("sync", p)
                        .child("Retry")
                        .on_click(cx.listener(|a, _, _, cx| a.refresh(cx))),
                )
        }
        b
    }
    // Like the web's UndoToast: 20 px from the right and bottom of the
    // main content area, so it never covers the sidebar or the inspector.
    fn toast_view(&self, p: Palette, cx: &Context<Self>) -> Option<Div> {
        let message = self.notice.clone()?;
        let undo = self.undo.is_some();
        Some(
            row()
                .absolute()
                .right(px(20.))
                .bottom(px(20.))
                .max_w(px(if undo { 420. } else { 480. }))
                .bg(p.elevated)
                .border_1()
                .border_color(p.strong)
                .rounded(px(10.))
                .shadow_lg()
                .occlude()
                .py(px(6.))
                .pl(px(14.))
                .pr(px(10.))
                .gap(px(12.))
                .text_size(px(13.))
                .child(
                    div()
                        .min_w_0()
                        .flex_shrink_1()
                        .when(undo, |d| d.max_w(px(240.)).truncate())
                        .child(message),
                )
                .when(undo, |d| {
                    d.child(
                        button("undo", p)
                            .flex_none()
                            .bg(p.hover)
                            .child(icon("RotateCcw", 14., p.text))
                            .child("Undo")
                            .child(
                                meta(
                                    if cfg!(target_os = "macos") {
                                        "⌘Z"
                                    } else {
                                        "Ctrl Z"
                                    },
                                    p,
                                )
                                .text_size(px(11.))
                                .rounded(px(4.))
                                .px_1()
                                .bg(p.hover),
                            )
                            .on_click(cx.listener(|a, _, _, cx| a.undo(cx))),
                    )
                })
                .child(
                    div()
                        .id("dismiss-notice")
                        .flex_none()
                        .cursor_pointer()
                        .text_size(px(11.))
                        .text_color(p.tertiary)
                        .hover(move |d| d.text_color(p.text))
                        .child("✕")
                        .on_click(cx.listener(|a, _, _, cx| {
                            a.notice = None;
                            cx.notify()
                        })),
                ),
        )
    }
    fn finish_resize(&mut self, cx: &mut Context<Self>) {
        if self.resizing.take().is_some() {
            self.prefs["width"] = json!(self.inspector_width);
            self.save_prefs();
            cx.notify()
        }
    }
    fn workspace(&mut self, p: Palette, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let width = f32::from(window.viewport_size().width);
        let compact = width < 952. && self.selected.is_some();
        let mut side = if self.sidebar_collapsed || compact {
            0.
        } else {
            1.
        };
        if let Some(start) = self.sidebar_start {
            let t = if cx.reduce_motion() {
                1.
            } else {
                spring(start, window)
            };
            side = if self.sidebar_collapsed { 1. - t } else { t };
            if t == 1. {
                self.sidebar_start = None
            }
        }
        let mut panes = row().size_full().min_h_0().items_stretch();
        if side > 0. {
            panes = panes.child(
                div()
                    .w(px(248. * side))
                    .flex_none()
                    .h_full()
                    .overflow_hidden()
                    .opacity(side)
                    .child(self.sidebar(p, cx)),
            )
        }
        let mut main = div()
            .relative()
            .min_w_0()
            .flex_1()
            .h_full()
            .child(self.views(window, cx));
        if self.sidebar_collapsed {
            main = main.child(
                button("expand-side", p)
                    .absolute()
                    .top(px(24.))
                    .left(px(15.))
                    .child(icon("PanelLeft", 16., p.secondary))
                    .on_click(cx.listener(|a, _, _, cx| a.toggle_sidebar(cx))),
            )
        }
        if let Some(toast) = self.toast_view(p, cx) {
            main = main.child(toast)
        }
        panes = panes.child(main);
        if self.selected.is_some() {
            let max = (width - 248. * side - 384.).clamp(320., 720.);
            let w = self.inspector_width.clamp(320., max);
            let t = if cx.reduce_motion() {
                1.
            } else {
                spring(self.inspector_opened, window)
            };
            let handle =
                div()
                    .id("inspector-grip")
                    .track_focus(&self.resize_focus)
                    .flex_none()
                    .w(px(8.))
                    .h_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .cursor(CursorStyle::ResizeColumn)
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |a, e: &MouseDownEvent, window, cx| {
                            a.resize_focus.focus(window, cx);
                            if e.click_count >= 2 {
                                a.inspector_width = 356.;
                                a.prefs["width"] = json!(356);
                                a.save_prefs();
                                a.resizing = None
                            } else {
                                a.resizing = Some((f32::from(e.position.x), w))
                            }
                            cx.notify()
                        }),
                    )
                    .child(div().w(px(3.)).h(px(40.)).rounded_full().bg(
                        if self.resizing.is_some() {
                            p.tertiary
                        } else {
                            p.strong
                        },
                    ));
            let panel = self.inspector(window, cx);
            panes = panes.child(
                row()
                    .flex_none()
                    .h_full()
                    .w(px((w + 8.) * t))
                    .overflow_hidden()
                    .opacity(t)
                    .child(handle)
                    .child(div().w(px(w)).h_full().flex_none().child(panel)),
            );
        }
        panes
    }
}
// Closed-form critically damped panel spring (near the web 520/46/0.9 spring).
fn spring(start: Instant, window: &Window) -> f32 {
    let t = start.elapsed().as_secs_f32();
    if t >= 0.29 {
        return 1.;
    }
    window.request_animation_frame();
    1. - (1. + 24. * t) * (-24. * t).exp()
}
impl Render for Orbit {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.palette(cx);
        let mut root = col()
            .id("orbit")
            .relative()
            .size_full()
            .overflow_hidden()
            .track_focus(&self.focus)
            .text_size(px(14.))
            .line_height(px(20.))
            .text_color(p.text)
            .when(cfg!(target_os = "linux"), |d| d.font_family("Inter"))
            .bg(if cfg!(target_os = "macos") {
                p.canvas.opacity(0.77)
            } else {
                p.canvas
            })
            .capture_key_down(cx.listener(Self::key))
            .capture_key_up(cx.listener(Self::key_up))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|a, _, w, cx| {
                    a.finish_resize(cx);
                    a.release_orb(w, cx)
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|a, _, w, cx| {
                    a.finish_resize(cx);
                    a.release_orb(w, cx)
                }),
            )
            .on_mouse_move(cx.listener(|app, e: &MouseMoveEvent, w, cx| {
                if let Some((x, width)) = app.resizing {
                    let max = (f32::from(w.viewport_size().width)
                        - 384.
                        - if app.sidebar_collapsed { 0. } else { 248. })
                    .clamp(320., 720.);
                    app.inspector_width = (width + x - f32::from(e.position.x))
                        .round()
                        .clamp(320., max);
                    cx.notify()
                }
            }));
        root = self.menu_handlers(root, cx);
        if cfg!(target_os = "macos") {
            root = root.child(div().h(px(30.)).w_full().flex_none().on_mouse_down(
                MouseButton::Left,
                |e, w, _| {
                    if e.click_count == 2 {
                        w.zoom_window()
                    } else {
                        w.start_window_move()
                    }
                },
            ))
        }
        if self.data.is_null() {
            root = root.child(self.signin(p, cx))
        } else {
            root = root.child(self.banner(p, cx)).child(
                div()
                    .p(px(8.))
                    .flex_1()
                    .min_h_0()
                    .child(self.workspace(p, window, cx)),
            );
            if self.multi.is_empty() {
                root = root.child(self.voice_dock(window, cx))
            }
            if self.dialog.panel != Panel::None {
                root = root.child(self.overlay(window, cx))
            }
        }
        if self.closing || self.auth_pending && !self.data.is_null() {
            root = root.child(
                div()
                    .absolute()
                    .inset_0()
                    .top(px(28.))
                    .occlude()
                    .bg(p.scrim),
            );
        }
        if self.data.is_null()
            && let Some(toast) = self.toast_view(p, cx)
        {
            root = root.child(toast)
        }
        root
    }
}
