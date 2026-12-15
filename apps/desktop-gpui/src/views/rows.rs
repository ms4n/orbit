use super::*;
use gpui_component::menu::ContextMenuExt;
use regex::Regex;
use std::sync::LazyLock;

#[derive(Clone)]
pub(super) struct DraggedTask {
    pub id: String,
    label: String,
    palette: Palette,
}
impl DraggedTask {
    pub(super) fn new(task: &Value, palette: Palette) -> Self {
        Self {
            id: s(task, "id"),
            label: s(task, "title"),
            palette,
        }
    }
}
impl Render for DraggedTask {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let p = self.palette;
        line()
            .rounded(px(9.))
            .px(px(12.))
            .h(px(40.))
            .bg(p.elevated)
            .border_1()
            .border_color(p.strong)
            .gap(px(8.))
            .shadow_lg()
            .child(icon("GripVertical", 14., p.tertiary))
            .child(
                title()
                    .max_w(px(320.))
                    .truncate()
                    .text_color(p.text)
                    .child(self.label.clone()),
            )
    }
}
pub(super) fn badge(p: Palette, tint: Option<Hsla>) -> Div {
    line()
        .flex_none()
        .gap(px(4.))
        .px(px(6.))
        .py(px(2.))
        .rounded_full()
        .text_size(px(11.))
        .line_height(px(14.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(tint.unwrap_or(p.secondary))
        .bg(tint.map_or(p.hover, |color| color.opacity(0.12)))
}

fn duration(minutes: u64) -> String {
    match (minutes / 60, minutes % 60) {
        (0, m) => format!("{m}m"),
        (h, 0) => format!("{h}h"),
        (h, m) => format!("{h}h {m}m"),
    }
}
fn linear_key(url: &str) -> Option<String> {
    static LINEAR: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new("(?i)^https://linear[.]app/[^/]+/issue/([a-z0-9]+-[0-9]+)").unwrap()
    });
    Some(LINEAR.captures(url)?[1].to_ascii_uppercase())
}

pub(super) fn checkbox(
    task: &Value,
    checked: bool,
    p: Palette,
    cx: &Context<Orbit>,
) -> Stateful<Div> {
    let id = s(task, "id");
    let priority = task["priority"].as_u64().unwrap_or(3);
    let border = match priority {
        1 => p.red,
        2 => p.orange,
        4 => p.strong,
        _ => {
            if p.dark {
                color("#5E5E62")
            } else {
                color("#C7C7CC")
            }
        }
    };
    let label = if checked { "Reopen" } else { "Complete" };
    line()
        .id(format!("check-{id}"))
        .role(Role::CheckBox)
        .aria_toggled(if checked {
            Toggled::True
        } else {
            Toggled::False
        })
        .aria_label(format!("{label} {}", field(task, "title")))
        .size(px(18.))
        .rounded(px(5.))
        .flex_none()
        .border(px(1.5))
        .border_color(border)
        .justify_center()
        .cursor_pointer()
        .hover(move |d| {
            d.bg(border.opacity(0.14))
                .border_color(border.blend(p.secondary.opacity(0.26)))
        })
        .when(checked, |d| {
            d.bg(p.green)
                .border_color(p.green)
                .child(icon("Check", 12., white()))
        })
        .on_click(cx.listener(move |app, _, _, cx| {
            cx.stop_propagation();
            if checked {
                app.views_state.completed_today = app.views_state.completed_today.saturating_sub(1);
                app.mutate(
                    "POST",
                    &format!("/api/v1/tasks/{id}/reopen"),
                    Value::Null,
                    cx,
                )
            } else {
                app.complete(&id, cx)
            }
        }))
}

fn metadata(
    task: &Value,
    project: Option<&Value>,
    implied: Option<NaiveDate>,
    now: NaiveDate,
    p: Palette,
) -> Div {
    let mut details = meta(p).gap(px(10.)).min_w_0().flex_wrap().gap_y(px(4.));
    if !field(task, "recurrenceRule").is_empty() {
        details = details.child(icon("Repeat", 12., p.tertiary))
    }
    if let Some(minutes) = task["estimatedMinutes"].as_u64().filter(|&m| m > 0) {
        details = details.child(
            line()
                .flex_none()
                .gap(px(4.))
                .child(icon("Clock", 12., p.tertiary))
                .child(duration(minutes)),
        );
    }
    if let Some(project) = project {
        details = details.child(
            line()
                .gap(px(6.))
                .min_w_0()
                .max_w(px(110.))
                .text_color(p.secondary)
                .child(dot(p, field(project, "color"), 8.))
                .child(div().truncate().child(s(project, "name"))),
        )
    }
    if let Ok(date) = field(task, "deadline").parse::<NaiveDate>()
        && date <= now + Days::new(2)
    {
        details = details.child(
            badge(p, Some(p.red))
                .rounded(px(5.))
                .child(icon("Flag", 12., p.red))
                .child(friendly(date, now)),
        );
    }
    if let Ok(date) = field(task, "scheduledDate").parse::<NaiveDate>()
        && Some(date) != implied
    {
        let color = if date < now { p.red } else { p.secondary };
        details = details.child(
            line()
                .flex_none()
                .gap(px(4.))
                .text_color(color)
                .child(icon("Calendar", 12., color.opacity(0.65)))
                .child(friendly(date, now)),
        );
    }
    details
}

impl Orbit {
    pub(super) fn drop_task(&mut self, drag: &DraggedTask, target: Target, cx: &mut Context<Self>) {
        let groups = sections(&self.data, &self.route, local_date());
        if let Some(patch) = sections::move_patch(&groups, &drag.id, target) {
            self.patch(&drag.id, patch, cx)
        }
    }
    pub(super) fn task_row(
        &self,
        task: &Value,
        children: &[&Value],
        project: Option<&Value>,
        implied: Option<NaiveDate>,
        p: Palette,
        cx: &Context<Self>,
    ) -> AnyElement {
        let id = s(task, "id");
        let multi = self.multi.contains(&id);
        let active =
            multi || self.selected.as_ref() == Some(&id) || self.focused.as_ref() == Some(&id);
        let expanded = self.views_state.expanded.contains(&id);
        let drag = line()
            .id(format!("move-{id}"))
            .flex_none()
            .w(px(14.))
            .h(px(32.))
            .cursor_grab()
            .opacity(0.)
            .group_hover("task", |d| d.opacity(0.5))
            .hover(|d| d.opacity(1.))
            .child(icon("GripVertical", 14., p.tertiary))
            .on_click(|_, _, cx| cx.stop_propagation())
            .on_drag(DraggedTask::new(task, p), |drag, _, _, cx| {
                cx.new(|_| drag.clone())
            });
        // A standard 532px inspector-open sheet still fits the web layout.
        // Stack the chips only if the row would crowd out its title.
        let compact = match self.views_state.size {
            SheetSize::Narrow => true,
            size => {
                let metadata = [
                    project.is_some(),
                    !task["estimatedMinutes"].is_null(),
                    !task["deadline"].is_null(),
                    task["scheduledDate"]
                        .as_str()
                        .is_some_and(|d| d.parse::<NaiveDate>().ok() != implied),
                    task["status"] == "waiting",
                    !field(task, "externalUrl").is_empty(),
                    !children.is_empty(),
                ];
                metadata.into_iter().filter(|present| *present).count()
                    >= if size == SheetSize::Regular { 6 } else { 4 }
            }
        };
        let label = title()
            .min_w_0()
            .line_clamp(2)
            .text_ellipsis()
            .child(s(task, "title"));
        let mut content = line()
            .min_w_0()
            .overflow_hidden()
            .gap(px(8.))
            .when(compact, |d| d.flex_wrap().gap_y(px(4.)));
        let label = if compact {
            Some(label)
        } else {
            content = content.flex_1().child(label);
            None
        };
        if task["status"] == "waiting" {
            content = content.child(badge(p, Some(p.purple)).child("Waiting"))
        }
        if let Some(key) = linear_key(field(task, "externalUrl")) {
            let url = s(task, "externalUrl");
            content = content.child(
                badge(p, None)
                    .rounded(px(5.))
                    .id(format!("linear-{id}"))
                    .cursor_pointer()
                    .child(icon("ExternalLink", 10., p.secondary))
                    .child(key)
                    .hover(|d| d.opacity(0.8))
                    .on_click(move |_, _, cx| {
                        cx.stop_propagation();
                        cx.open_url(&url)
                    }),
            );
        }
        if !children.is_empty() {
            let key = id.clone();
            content = content.child(
                button(format!("subtasks-{id}"), p)
                    .gap(px(2.))
                    .text_size(px(11.))
                    .text_color(p.tertiary)
                    .h(px(20.))
                    .when(expanded, |d| d.bg(p.hover))
                    .aria_label(if expanded {
                        "Hide subtasks"
                    } else {
                        "Show subtasks"
                    })
                    .child(icon("GitBranch", 12., p.tertiary))
                    .child(children.len().to_string())
                    .child(icon(
                        if expanded {
                            "ChevronDown"
                        } else {
                            "ChevronRight"
                        },
                        12.,
                        p.tertiary,
                    ))
                    .on_click(cx.listener(move |app, _, _, cx| {
                        cx.stop_propagation();
                        toggle(&mut app.views_state.expanded, key.clone());
                        cx.notify()
                    })),
            );
        }
        let details = metadata(task, project, implied, local_date(), p);
        let body = if let Some(label) = label {
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .gap(px(3.))
                .py(px(6.))
                .child(label)
                .child(content.child(details))
        } else {
            line()
                .flex_1()
                .min_w_0()
                .gap(px(10.))
                .child(content)
                .child(details)
        };
        let focus = id.clone();
        let destination = id.clone();
        let row = line()
            .id(format!("task-{id}"))
            .role(Role::ListItem)
            .aria_label(s(task, "title"))
            .aria_selected(active)
            .group("task")
            .min_h(px(44.))
            .gap(px(10.))
            .px(px(10.))
            .rounded(px(9.))
            .cursor_pointer()
            .when(active, |d| d.bg(p.active))
            .when(multi, |d| d.border_1().border_color(p.text))
            .when(!active, |d| d.hover(move |d| d.bg(p.hover)))
            .child(drag)
            .child(checkbox(task, false, p, cx))
            .child(body)
            .on_click(cx.listener(move |app, e: &ClickEvent, w, cx| {
                app.focus.focus(w, cx);
                app.focused = Some(focus.clone());
                if e.modifiers().shift {
                    toggle(&mut app.multi, focus.clone());
                    cx.notify()
                } else {
                    app.select(Some(focus.clone()), cx)
                }
            }))
            .drag_over::<DraggedTask>(move |d, _, _, _| {
                d.bg(p.blue.opacity(0.09)).border_t_1().border_color(p.blue)
            })
            .on_drop(cx.listener(move |app, drag: &DraggedTask, _, cx| {
                app.drop_task(drag, Target::Row(&destination), cx)
            }))
            .context_menu(actions::task_menu(cx.weak_entity(), id));
        let mut block = div().pt(px(2.)).child(row);
        if expanded && !children.is_empty() {
            let mut sub = div()
                .ml(px(43.))
                .pl(px(12.))
                .py(px(4.))
                .mb(px(4.))
                .border_l_1()
                .border_color(p.border);
            for child in children {
                let key = s(child, "id");
                sub = sub.child(
                    line()
                        .id(format!("child-{key}"))
                        .px(px(8.))
                        .gap(px(10.))
                        .rounded(px(8.))
                        .h(px(32.))
                        .cursor_pointer()
                        .hover(move |d| d.bg(p.hover))
                        .child(checkbox(child, false, p, cx))
                        .child(
                            div()
                                .truncate()
                                .text_size(px(13.))
                                .text_color(p.secondary)
                                .child(s(child, "title")),
                        )
                        .on_click(
                            cx.listener(move |app, _, _, cx| app.select(Some(key.clone()), cx)),
                        ),
                );
            }
            block = block.child(sub)
        }
        block.into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[::core::prelude::v1::test]
    fn linked_issues_and_durations() {
        assert_eq!(
            linear_key("https://linear.app/space/issue/eng-120/title").as_deref(),
            Some("ENG-120")
        );
        assert_eq!(
            linear_key("https://linear.app.fake/space/issue/eng-120"),
            None
        );
        assert_eq!(
            [duration(5), duration(60), duration(73)],
            ["5m", "1h", "1h 13m"]
        );
    }
}
