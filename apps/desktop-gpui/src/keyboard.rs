//! Shortcuts are routed before the task list sees them. Text editors and open
//! menus keep their own commands, including undo, formatting and IME input.
use super::*;

fn destination(key: &str) -> Option<&'static str> {
    Some(match key {
        "i" => "inbox",
        "t" => "today",
        "u" => "upcoming",
        "w" => "waiting",
        "a" => "all",
        _ => return None,
    })
}
fn focus_index(count: usize, index: Option<usize>, forward: bool) -> Option<usize> {
    if count == 0 {
        return None;
    }
    Some(match index {
        None => 0,
        Some(i) if forward => (i + 1).min(count - 1),
        Some(i) => i.saturating_sub(1),
    })
}
fn grip_width(current: f32, max: f32, key: &str, large: bool) -> Option<f32> {
    let step = if large { 48. } else { 16. };
    let width = current.clamp(320., max);
    let next = match key {
        "left" => width + step,
        "right" => width - step,
        "home" | "enter" => 356.,
        _ => return None,
    };
    Some(next.clamp(320., max))
}

impl Orbit {
    pub(crate) fn key(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        if self.auth_pending || self.closing {
            if self.logging_in && e.keystroke.key == "escape" {
                self.api.cancel_login();
            }
            return;
        }
        if self.data.is_null() {
            return;
        }
        if self.dialog.panel != Panel::None {
            self.prefix = None;
            self.dialog_key(e, w, cx);
            return;
        }
        if self.voice_key(e, w, cx) {
            w.prevent_default();
            cx.stop_propagation();
            return;
        }
        let m = e.keystroke.modifiers;
        let key = e.keystroke.key.to_ascii_lowercase();
        let key = key.as_str();
        if m.alt || e.prefer_character_input && (m.control || m.platform) {
            return;
        }
        if key == "escape" && self.dismiss_inspector_menu(w, cx) {
            w.prevent_default();
            cx.stop_propagation();
            return;
        }
        let inline = self.views_editing(w, cx);
        let inspector = self.inspector_editing(w, cx);
        let editing = inline || inspector;
        if m.platform || m.control {
            self.prefix = None;
            if e.is_held {
                return;
            }
            match key {
                "k" if self.note_focused(w, cx) => return,
                "k" | "f" => self.open(Panel::Search, w, cx),
                "\\" => self.toggle_sidebar(cx),
                "b" if !editing => self.toggle_sidebar(cx),
                "z" if !editing && !m.shift => self.undo(cx),
                _ => return,
            }
            w.prevent_default();
            cx.stop_propagation();
            return;
        }
        if editing {
            self.prefix = None;
            if key == "escape" && inspector {
                self.focus.focus(w, cx);
                w.prevent_default();
                cx.stop_propagation();
            }
            return;
        }
        let resizing = self.resize_focus.is_focused(w);
        if resizing && self.selected.is_some() {
            let viewport = f32::from(w.viewport_size().width);
            let sidebar = if self.sidebar_collapsed || viewport < 952. {
                0.
            } else {
                248.
            };
            let max = (viewport - sidebar - 384.).clamp(320., 720.);
            if let Some(width) = grip_width(self.inspector_width, max, key, m.shift) {
                self.inspector_width = width;
                self.prefs["width"] = json!(width);
                self.save_prefs();
                w.prevent_default();
                cx.stop_propagation();
                cx.notify();
                return;
            }
        }
        if !self.focus.is_focused(w) && !resizing && w.focused(cx).is_some() {
            return;
        }
        if e.is_held && !matches!(key, "j" | "k" | "up" | "down") {
            return;
        }
        if self
            .prefix
            .take()
            .is_some_and(|t| t.elapsed() < Duration::from_millis(800))
            && let Some(dest) = destination(key)
        {
            self.navigate(dest.into(), cx);
            w.prevent_default();
            cx.stop_propagation();
            return;
        }
        match key {
            "escape" => {
                if !self.multi.is_empty() {
                    self.multi.clear()
                } else if self.selected.is_some() {
                    self.select(None, cx);
                    self.focus.focus(w, cx)
                } else {
                    return;
                }
            }
            "g" => self.prefix = Some(Instant::now()),
            "n" => self.capture(None, w, cx),
            "?" => self.open(Panel::Help, w, cx),
            "/" if m.shift || e.keystroke.key_char.as_deref() == Some("?") => {
                self.open(Panel::Help, w, cx)
            }
            "/" if self.multi.is_empty() => self.open(Panel::Type, w, cx),
            "j" | "k" | "down" | "up" | "enter" | "e" | "space" | "d" | "p" | "1" | "2" | "3"
            | "4" | "w" | "x" => {
                let ids = self.visible_ids();
                let pos = self
                    .focused
                    .as_ref()
                    .and_then(|id| ids.iter().position(|t| t == id));
                if ids.is_empty() {
                    return;
                }
                let id = &ids[pos.unwrap_or_default()];
                match key {
                    "j" | "k" | "down" | "up" => {
                        let forward = matches!(key, "j" | "down");
                        self.focused = focus_index(ids.len(), pos, forward).map(|i| ids[i].clone());
                    }
                    "enter" | "e" => self.select(Some(id.clone()), cx),
                    "space" => self.complete(id, cx),
                    "d" => {
                        self.focused = Some(id.clone());
                        self.reschedule(vec![id.clone()], w, cx)
                    }
                    "x" => {
                        if !self.multi.remove(id) {
                            self.multi.insert(id.clone());
                        }
                    }
                    "p" | "1" | "2" | "3" | "4" => {
                        let current = self
                            .task(id)
                            .and_then(|t| t["priority"].as_u64())
                            .unwrap_or(3);
                        let next = key.parse::<u64>().unwrap_or(current % 4 + 1);
                        self.patch(id, json!({"priority":next}), cx);
                    }
                    "w" => {
                        let waiting = self.task(id).is_some_and(|t| t["status"] == "waiting");
                        self.patch(id, json!({"status":if waiting{"open"}else{"waiting"}}), cx)
                    }
                    _ => unreachable!(),
                }
            }
            _ => return,
        }
        w.prevent_default();
        cx.stop_propagation();
        cx.notify();
    }
    pub(crate) fn key_up(&mut self, e: &KeyUpEvent, w: &mut Window, cx: &mut Context<Self>) {
        self.voice_up(e, w, cx)
    }
    pub(crate) fn help(&self, p: Palette, cx: &Context<Self>) -> Div {
        let command = if cfg!(target_os = "macos") {
            "⌘"
        } else {
            "Ctrl"
        };
        let key = |name: &'static str| {
            row()
                .h(px(18.))
                .min_w(px(18.))
                .justify_center()
                .rounded(px(5.))
                .px(px(5.))
                .border_1()
                .border_color(p.strong)
                .bg(p.surface.opacity(0.85))
                .text_size(px(11.))
                .line_height(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(p.secondary)
                .child(name)
        };
        let group = |title: &'static str, actions: &[(&'static str, &'static str)]| {
            let mut block = col().gap(px(6.)).child(
                meta(title, p)
                    .text_color(p.tertiary)
                    .font_weight(FontWeight::SEMIBOLD)
                    .mb(px(2.)),
            );
            for &(label, keys) in actions {
                block = block.child(
                    row()
                        .gap(px(4.))
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(p.secondary)
                                .child(label),
                        )
                        .child(
                            row().gap(px(4.)).flex_none().children(
                                keys.split_whitespace()
                                    .map(|k| match k {
                                        "cmd" => key(command),
                                        "opt" => key(if cfg!(target_os = "macos") { "⌥" } else { "Alt" }),
                                        _ => key(k),
                                    }),
                            ),
                        ),
                );
            }
            block
        };
        let grid = row()
            .items_start()
            .gap(px(20.))
            .w_full()
            .child(
                col()
                    .flex_1()
                    .gap(px(20.))
                    .child(group(
                        "Capture & Search",
                        &[
                            ("Quick Capture", "N"),
                            ("Quick add from anywhere", "opt P"),
                            ("Open Orbit from anywhere", "opt O"),
                            ("Command Palette", "cmd K"),
                            ("Global Search", "cmd F"),
                            ("Show / hide sidebar", "cmd B"),
                            ("Speak (tap or hold)", "V"),
                            ("Type a command", "/"),
                            ("Keyboard Shortcuts", "?"),
                        ],
                    ))
                    .child(group(
                        "Task Actions",
                        &[
                            ("Complete focused task", "Space"),
                            ("Open details", "Enter"),
                            ("Quick reschedule", "D"),
                            ("Set priority", "1–4"),
                            ("Cycle priority", "P"),
                            ("Toggle Waiting status", "W"),
                            ("Toggle multi-select", "X"),
                            ("Undo last action", "cmd Z"),
                        ],
                    )),
            )
            .child(
                col()
                    .flex_1()
                    .gap(px(20.))
                    .child(group(
                        "Navigation",
                        &[
                            ("Move task focus", "J K"),
                            ("Go to Inbox", "G I"),
                            ("Go to Today", "G T"),
                            ("Go to Upcoming", "G U"),
                            ("Go to Waiting", "G W"),
                            ("Go to All", "G A"),
                        ],
                    ))
                    .child(group(
                        "Task Inspector",
                        &[
                            ("Resize at divider", "← →"),
                            ("Resize faster", "Shift ← →"),
                            ("Reset width", "Home"),
                            ("Close details", "Esc"),
                        ],
                    )),
            );
        col()
            .p(px(20.))
            .gap(px(16.))
            .flex_none()
            .child(
                row()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(15.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Keyboard Shortcuts"),
                    )
                    .child(
                        key("Esc")
                            .id("help-dismiss")
                            .cursor_pointer()
                            .on_click(cx.listener(|app, _, w, cx| app.close(w, cx))),
                    ),
            )
            .child(grid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[::core::prelude::v1::test]
    fn focus_selects_first_then_clamps_to_edges() {
        assert_eq!(focus_index(0, None, true), None);
        assert_eq!(focus_index(5, None, false), Some(0));
        assert_eq!(focus_index(5, Some(4), true), Some(4));
        assert_eq!(focus_index(5, Some(3), false), Some(2));
        assert_eq!(focus_index(5, Some(0), false), Some(0));
    }
    #[::core::prelude::v1::test]
    fn divider_honors_both_limits_and_resets() {
        assert_eq!(grip_width(356., 720., "left", true), Some(404.));
        assert_eq!(grip_width(336., 720., "right", true), Some(320.));
        assert_eq!(grip_width(640., 450., "right", false), Some(434.));
        assert_eq!(grip_width(640., 450., "home", false), Some(356.));
        assert_eq!(grip_width(640., 330., "enter", false), Some(330.));
    }
}
