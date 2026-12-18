//! Main task sheet. Task data lives in Orbit. This module owns presentation state,
//! plus the separate completed / discarded task query for the active account.
use crate::*;
use chrono::{Datelike, Days, NaiveDate};
use gpui_component::input::{Input, InputEvent, InputState};
use std::collections::{HashMap, HashSet};

mod actions;
mod grid;
mod list;
mod rows;
mod sections;
pub(crate) use sections::midpoint;
pub(crate) use sections::friendly;
use sections::{Section, Target, field, local_date, sections};
pub use sections::{matches_filter, route_count};

#[derive(Default, Clone, Copy, Eq, PartialEq)]
enum Mode {
    #[default]
    List,
    Board,
    Calendar,
}
#[derive(Default, Clone, Copy, PartialEq, Eq)]
enum SheetSize {
    Narrow,
    Compact,
    #[default]
    Regular,
}
impl SheetSize {
    fn measure(width: Pixels) -> Self {
        if width < px(488.) {
            Self::Narrow
        } else if width < px(656.) {
            Self::Compact
        } else {
            Self::Regular
        }
    }
}
#[derive(Default)]
pub(crate) struct ViewsState {
    size: SheetSize,
    mode: Mode,
    mode_start: Option<(Mode, std::time::Instant)>,
    month: Option<NaiveDate>,
    full_day: Option<NaiveDate>,
    route: String,
    account: String,
    expanded: HashSet<String>,
    folded: HashSet<String>,
    show_completed: bool,
    pub(crate) completed_today: usize,
    history: Vec<Value>,
    query: Option<String>,
    load_error: Option<String>,
    pending: bool,
    generation: u64,
    edit: Option<list::InlineEdit>,
    confirming: Option<(String, std::time::Instant)>,
    scroll: ScrollHandle,
    last_focus: Option<String>,
}
impl ViewsState {
    pub(crate) fn invalidate(&mut self) {
        self.generation += 1;
        self.query = None;
    }
    fn reset_scroll(&mut self) {
        self.scroll.set_offset(point(px(0.), px(0.)));
        self.last_focus = None;
    }
    fn folds_path(account: &str) -> Option<std::path::PathBuf> {
        use sha2::{Digest, Sha256};
        let dirs = directories::ProjectDirs::from("app", "orbit", "Orbit")?;
        let file = format!("sections-{:x}.json", Sha256::digest(account));
        Some(dirs.data_local_dir().join(file))
    }
    fn switch_account(&mut self, account: String) {
        let folded = Self::folds_path(&account)
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        *self = Self {
            account,
            folded,
            generation: self.generation + 1,
            ..Default::default()
        };
    }
    fn toggle_fold(&mut self, key: String) {
        toggle(&mut self.folded, key);
        if let Some(path) = Self::folds_path(&self.account)
            && let Some(dir) = path.parent()
            && let Ok(bytes) = serde_json::to_vec(&self.folded)
            && std::fs::create_dir_all(dir).is_ok()
        {
            let _ = std::fs::write(path, bytes);
        }
    }
}
fn toggle(set: &mut HashSet<String>, id: String) {
    if !set.remove(&id) {
        set.insert(id);
    }
}

fn line() -> Div {
    div().flex().items_center()
}
fn meta(p: Palette) -> Div {
    line()
        .text_size(px(if cfg!(target_os = "linux") { 12.5 } else { 12. }))
        .line_height(px(16.))
        .text_color(p.tertiary)
}
fn title() -> Div {
    div()
        .text_size(px(if cfg!(target_os = "linux") { 14.5 } else { 14. }))
        .line_height(px(20.))
        .font_weight(FontWeight(450.))
}
fn caption(p: Palette) -> Div {
    meta(p)
        .text_color(p.secondary)
        .font_weight(if cfg!(target_os = "linux") {
            FontWeight::BOLD
        } else {
            FontWeight::SEMIBOLD
        })
}
fn dot(p: Palette, hex: &str, sz: f32) -> Div {
    div()
        .size(px(sz))
        .rounded_full()
        .flex_none()
        .bg(p.tint(hex))
}
fn button(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    line()
        .id(id)
        .role(Role::Button)
        .flex_none()
        .justify_center()
        .gap(px(4.))
        .h(px(26.))
        .px(px(6.))
        .rounded(px(6.))
        .text_size(px(12.))
        .text_color(p.secondary)
        .cursor_pointer()
        .hover(move |d| d.bg(p.hover).text_color(p.text))
}

impl Orbit {
    pub(crate) fn visible_ids(&self) -> Vec<String> {
        sections(&self.data, &self.route, local_date())
            .into_iter()
            .filter(|g| {
                self.views_state.mode != Mode::List
                    || !g.project_group
                    || !self.views_state.folded.contains(g.id)
            })
            .flat_map(|g| g.tasks)
            .map(|t| s(t, "id"))
            .collect()
    }

    fn load_history(&mut self, cx: &mut Context<Self>) {
        let query = if self.route == "trash" {
            "/api/v1/tasks?view=trash".to_string()
        } else if self.views_state.show_completed {
            let mut path = "/api/v1/tasks?view=completed&limit=30".to_string();
            if let Some(pid) = self.route.strip_prefix("project:") {
                path.push_str(&format!("&projectId={pid}"))
            }
            path
        } else {
            return;
        };
        if self.views_state.query.as_ref() == Some(&query) {
            return;
        }
        let account = self.views_state.account.clone();
        let api = self.api.for_account(&account);
        let trash = self.route == "trash";
        let state = &mut self.views_state;
        state.query = Some(query.clone());
        state.pending = true;
        state.load_error = None;
        let generation = state.generation;
        let request = cx
            .background_executor()
            .spawn(async move { api.request("GET", &query, Value::Null) });
        cx.spawn(async move |this, cx| {
            let result = request.await;
            let _ = this.update(cx, |app, cx| {
                let state = &mut app.views_state;
                if state.generation != generation || field(&app.data["user"], "email") != account {
                    return;
                }
                state.pending = false;
                match result {
                    Ok(data) => {
                        state.history = items(&data, "tasks")
                            .iter()
                            .filter(|t| {
                                if trash {
                                    !t["deletedAt"].is_null()
                                } else {
                                    t["status"] == "completed" || !t["completedAt"].is_null()
                                }
                            })
                            .cloned()
                            .collect()
                    }
                    Err(e) => state.load_error = Some(format!("Couldn’t load tasks. {e}")),
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub(crate) fn views(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        if self.route == "roadmap" {
            return self.roadmap(cx);
        }
        if self.route == "my-work" {
            return self.my_work_board(cx);
        }
        if let Some(slug) = self.route.strip_prefix("team:") {
            let slug = slug.to_string();
            return self.team_board(&slug, cx);
        }
        if let Some(kind) = self.route.strip_prefix("reports:") {
            let kind = kind.to_string();
            return self.report_board(&kind, cx);
        }
        let p = self.palette(cx);
        let state = &mut self.views_state;
        if state.account != field(&self.data["user"], "email") {
            state.switch_account(s(&self.data["user"], "email"));
        }
        if state.route != self.route {
            state.route = self.route.clone();
            state.show_completed = false;
            state.history.clear();
            state.edit = None;
            state.confirming = None;
            state.invalidate();
            state.reset_scroll();
        }
        self.load_history(cx);
        let now = local_date();
        let groups = sections(&self.data, &self.route, now);
        if let Some((_, start)) = self.views_state.mode_start {
            if start.elapsed().as_secs_f32() > 0.25 || cx.reduce_motion() {
                self.views_state.mode_start = None
            } else {
                window.request_animation_frame()
            }
        }
        let state = &self.views_state;
        let trash = self.route == "trash";
        let mode = if trash { Mode::List } else { state.mode };
        let count = if trash {
            state.history.len()
        } else {
            groups.iter().map(|g| g.tasks.len()).sum()
        };
        let mut reveal = None;
        let children = match (trash, mode) {
            (true, _) => self.trash_rows(p, cx),
            (_, Mode::Calendar) => vec![self.calendar(&groups, now, p, cx)],
            (_, Mode::Board) => vec![self.board(&groups, p, cx)],
            (_, Mode::List) => self.list_rows(&groups, now, p, cx, &mut reveal),
        };
        if state.last_focus != self.focused
            && let Some(index) = reveal
        {
            // Leave space under the focused row for the orb or selection bar.
            let scroll = &state.scroll;
            if let Some(bounds) = scroll.bounds_for_item(index) {
                let offset = scroll.offset();
                let overlap = bounds.bottom() + offset.y + px(100.) - scroll.bounds().bottom();
                if overlap > px(0.) {
                    scroll.set_offset(point(
                        offset.x,
                        (offset.y - overlap).max(-scroll.max_offset().y),
                    ));
                }
            }
            scroll.scroll_to_item(index)
        }
        self.views_state.last_focus = self.focused.clone();
        let scroll = self.views_state.scroll.clone();
        let wide = mode != Mode::List;
        let sheet_size = self.views_state.size;
        let weak = cx.weak_entity();
        let body = div()
            .id("task-body")
            .flex()
            .flex_col()
            .items_center()
            .flex_1()
            .min_h_0()
            .w_full()
            .overflow_y_scroll()
            .track_scroll(&scroll)
            .px(px(24.))
            .pb(px(112.))
            .on_drag_move::<rows::DraggedTask>(cx.listener(
                move |_, ev: &DragMoveEvent<rows::DraggedTask>, _, cx| {
                    let y = ev.event.position.y;
                    let bounds = scroll.bounds();
                    let step = if y < bounds.top() + px(32.) {
                        12.
                    } else if y > bounds.bottom() - px(32.) {
                        -12.
                    } else {
                        return;
                    };
                    let offset = scroll.offset();
                    scroll.set_offset(point(
                        offset.x,
                        (offset.y + px(step)).clamp(-scroll.max_offset().y, px(0.)),
                    ));
                    cx.notify();
                },
            ))
            .children(children.into_iter().map(|child| {
                div()
                    .flex_none()
                    .w_full()
                    .max_w(px(if wide { 912. } else { 712. }))
                    .child(child)
            }));
        div()
            .on_children_prepainted(move |children, window, _| {
                // Use the actual pane width, which changes independently of the window
                // when either the sidebar or the inspector is resized.
                if let Some(header) = children.first() {
                    let size = SheetSize::measure(header.size.width);
                    if size != sheet_size {
                        let weak = weak.clone();
                        window.on_next_frame(move |_, cx| {
                            let _ = weak.update(cx, |app, cx| {
                                app.views_state.size = size;
                                cx.notify()
                            });
                        });
                    }
                }
            })
            .relative()
            .size_full()
            .flex()
            .flex_col()
            .overflow_hidden()
            .bg(p.pane)
            .text_color(p.text)
            .rounded(px(12.))
            .border_1()
            .border_color(p.border)
            .shadow_xs()
            .child(self.view_header(count, mode, now, p, cx))
            .child(body)
            .child(
                div()
                    .absolute()
                    .bottom_0()
                    .left_0()
                    .right_0()
                    .h(px(32.))
                    .bg(linear_gradient(
                        180.,
                        linear_color_stop(p.pane.opacity(0.), 0.),
                        linear_color_stop(p.pane, 1.),
                    )),
            )
            .when(!self.multi.is_empty(), |d| d.child(self.bulk_bar(p, cx)))
            .into_any_element()
    }
    fn view_header(
        &self,
        count: usize,
        mode: Mode,
        now: NaiveDate,
        p: Palette,
        cx: &Context<Self>,
    ) -> Div {
        let is_today = self.route == "today";
        let mut heading = line().min_w_0().gap(px(10.)).items_baseline();
        if let Some(id) = self.route.strip_prefix("project:")
            && let Some(project) = items(&self.data, "projects")
                .iter()
                .find(|pr| pr["id"] == id)
        {
            heading = heading.child(dot(p, field(project, "color"), 12.).self_center());
        }
        heading = heading.child(
            div()
                .truncate()
                .text_size(px(if cfg!(target_os = "linux") { 27. } else { 26. }))
                .line_height(px(32.))
                .font_weight(if cfg!(target_os = "linux") {
                    FontWeight::BOLD
                } else {
                    FontWeight::SEMIBOLD
                })
                .child(self.title()),
        );
        if is_today && self.views_state.size != SheetSize::Narrow {
            heading = heading.child(
                meta(p)
                    .truncate()
                    .self_center()
                    .mt(px(8.))
                    .child(now.format("%a, %b %-d").to_string()),
            );
        } else if !is_today && (count > 0 || self.route == "trash") {
            heading = heading.child(
                div()
                    .text_size(px(15.))
                    .text_color(p.tertiary)
                    .font_weight(FontWeight::MEDIUM)
                    .child(count.to_string()),
            );
        }
        let mut buttons = line().gap(px(12.)).flex_none();
        let done = self.views_state.completed_today;
        if is_today && count + done > 0 {
            buttons = buttons.child(progress(done, count + done, p));
        }
        // Orbit's view switch uses a critically damped, 560/40/0.7 spring.
        let (previous, progress) =
            self.views_state
                .mode_start
                .map_or((mode, 1.), |(previous, start)| {
                    let t = 28.3 * start.elapsed().as_secs_f32();
                    (previous, 1. - (1. + t) * (-t).exp())
                });
        let lerp = |from: f32, to: f32| from + (to - from) * progress;
        let max_width = |mode| if mode == Mode::List { 760. } else { 912. };
        if self.route != "trash" {
            let left = 3. + 32. * lerp(previous as u8 as f32, mode as u8 as f32);
            let mut picker = line()
                .relative()
                .child(
                    div()
                        .absolute()
                        .left(px(left))
                        .top(px(3.))
                        .w(px(32.))
                        .h(px(24.))
                        .rounded(px(6.))
                        .bg(p.surface)
                        .shadow_sm(),
                )
                .rounded(px(9.))
                .p(px(3.))
                .bg(p.hover)
                .border_1()
                .border_color(p.border);
            for (kind, name, label) in [
                (Mode::List, "ListGlyph", "List view"),
                (Mode::Board, "BoardGlyph", "Board view"),
                (Mode::Calendar, "CalendarGlyph", "Calendar view"),
            ] {
                let selected = kind == mode;
                picker = picker.child(
                    line()
                        .id(name)
                        .role(Role::Button)
                        .aria_label(label)
                        .w(px(32.))
                        .h(px(24.))
                        .rounded(px(6.))
                        .justify_center()
                        .cursor_pointer()
                        .aria_selected(selected)
                        .when(!selected, |d| d.hover(move |d| d.bg(p.hover)))
                        .child(icon(name, 16., if selected { p.text } else { p.tertiary }))
                        .on_click(cx.listener(move |app, _, _, cx| {
                            if app.views_state.mode != kind {
                                app.views_state.mode_start =
                                    Some((app.views_state.mode, std::time::Instant::now()));
                                app.views_state.mode = kind;
                                app.views_state.edit = None;
                                app.views_state.reset_scroll();
                                cx.notify();
                            }
                        })),
                );
            }
            buttons = buttons.child(picker)
        }
        line()
            .w_full()
            .justify_center()
            .flex_none()
            .pl(px(if self.sidebar_collapsed { 56. } else { 24. }))
            .pr(px(24.))
            .pt(px(27.))
            .pb(px(16.))
            .child(
                line()
                    .w_full()
                    .max_w(px(lerp(max_width(previous), max_width(mode))))
                    .gap(px(12.))
                    .justify_between()
                    .child(heading)
                    .child(buttons),
            )
    }
}
fn progress(done: usize, total: usize, p: Palette) -> Div {
    let fraction = (done as f32 / total as f32).min(1.);
    let ring = canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            for (amount, color) in [
                (1., p.strong),
                (fraction, if done == total { p.green } else { p.text }),
            ] {
                if amount == 0. {
                    continue;
                }
                let mut path = PathBuilder::stroke(px(2.));
                for i in 0..=64 {
                    let theta = std::f32::consts::TAU * amount * i as f32 / 64.;
                    let pt = bounds.center() + point(px(8. * theta.sin()), px(-8. * theta.cos()));
                    if i == 0 {
                        path.move_to(pt)
                    } else {
                        path.line_to(pt)
                    }
                }
                if let Ok(path) = path.build() {
                    window.paint_path(path, color);
                }
            }
        },
    )
    .size(px(18.));
    meta(p)
        .gap(px(6.))
        .child(ring)
        .child(format!("{done} / {total}"))
}
