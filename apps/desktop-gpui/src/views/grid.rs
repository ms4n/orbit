use super::*;
use chrono::Months;
use gpui_component::menu::ContextMenuExt;
use rows::{DraggedTask, badge, checkbox};

fn month_cells(first: NaiveDate) -> Vec<Option<NaiveDate>> {
    let mut cells = vec![None; first.weekday().num_days_from_sunday() as usize];
    cells.extend(
        (0..31)
            .map(|i| first + Days::new(i))
            .take_while(|date| date.month() == first.month())
            .map(Some),
    );
    cells.resize(cells.len().div_ceil(7) * 7, None);
    cells
}

impl Orbit {
    pub(super) fn calendar(
        &self,
        groups: &[Section],
        now: NaiveDate,
        p: Palette,
        cx: &Context<Self>,
    ) -> AnyElement {
        let current = now.with_day(1).unwrap();
        let month = self.views_state.month.unwrap_or(current);
        let mut by_date = HashMap::<NaiveDate, Vec<&Value>>::new();
        let mut push = |task| {
            let t: &Value = task;
            if let Some(iso) = t["scheduledDate"]
                .as_str()
                .or_else(|| t["deadline"].as_str())
                && let Ok(date) = iso.parse::<NaiveDate>()
            {
                by_date.entry(date).or_default().push(t)
            }
        };
        if self.route.starts_with("project:") || self.route.starts_with("saved-view:") {
            for group in groups {
                for task in &group.tasks {
                    push(*task)
                }
            }
        } else {
            for t in items(&self.data, "tasks")
                .iter()
                .filter(|t| sections::top(t))
            {
                push(t)
            }
        }
        let button_month = |name: &'static str, icon_name: &'static str, target: NaiveDate| {
            button(name, p)
                .aria_label(name)
                .h(px(28.))
                .when(target == month, |d| d.opacity(0.4))
                .when(icon_name.is_empty(), |d| d.child(name))
                .when(!icon_name.is_empty(), |d| {
                    d.child(icon(icon_name, 16., p.secondary))
                })
                .on_click(cx.listener(move |app, _, _, cx| {
                    app.views_state.month = Some(target);
                    cx.notify();
                }))
        };
        let toolbar = line()
            .justify_between()
            .mt(px(4.))
            .mb(px(16.))
            .child(
                line()
                    .text_size(px(14.))
                    .gap(px(5.))
                    .child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(month.format("%B").to_string()),
                    )
                    .child(div().text_color(p.tertiary).child(month.year().to_string())),
            )
            .child(
                line()
                    .gap(px(2.))
                    .child(button_month(
                        "Previous month",
                        "ChevronLeft",
                        month - Months::new(1),
                    ))
                    .child(button_month("Today", "", current))
                    .child(button_month(
                        "Next month",
                        "ChevronRight",
                        month + Months::new(1),
                    )),
            );
        let weekdays = meta(p)
            .text_size(px(11.))
            .mb(px(6.))
            .font_weight(FontWeight::MEDIUM)
            .children(
                ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
                    .map(|name| div().flex_1().min_w_0().pl(px(8.)).child(name)),
            );
        let mut grid = div()
            .flex()
            .flex_col()
            .overflow_hidden()
            .rounded(px(10.))
            .border_1()
            .border_color(p.border)
            .bg(p.border)
            .gap(px(1.));
        for week in month_cells(month).chunks(7) {
            let mut strip = div().flex().w_full().gap(px(1.));
            for slot in week {
                let cell = div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .min_h(px(92.))
                    .gap(px(4.))
                    .p(px(6.))
                    .bg(p.pane);
                let Some(date) = *slot else {
                    strip = strip.child(cell);
                    continue;
                };
                let tasks = by_date.get(&date).map(Vec::as_slice).unwrap_or_default();
                let mut day = cell
                    .id(format!("calendar-{date}"))
                    .group("day")
                    .aria_label(format!("Add task on {date}"))
                    .cursor_pointer()
                    .hover(move |d| d.bg(p.pane.blend(p.hover)))
                    .on_click(cx.listener(move |app, _, window, cx| {
                        app.capture(Some(date.to_string()), window, cx)
                    }))
                    .drag_over::<DraggedTask>(move |d, _, _, _| {
                        d.bg(p.pane.blend(p.blue.opacity(0.1)))
                    })
                    .on_drop(cx.listener(move |app, drag: &DraggedTask, _, cx| {
                        app.patch(&drag.id, json!({"scheduledDate":date.to_string()}), cx)
                    }))
                    .child(
                        line()
                            .justify_between()
                            .child(
                                meta(p)
                                    .size(px(20.))
                                    .rounded_full()
                                    .justify_center()
                                    .text_size(px(11.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .when(date == now, |d| d.bg(p.text).text_color(p.surface))
                                    .child(date.day().to_string()),
                            )
                            .child(
                                div()
                                    .opacity(0.)
                                    .group_hover("day", |d| d.opacity(1.))
                                    .child(icon("Plus", 14., p.tertiary)),
                            ),
                    );
                let open = self.views_state.full_day == Some(date);
                for task in tasks.iter().take(if open { tasks.len() } else { 3 }) {
                    let id = s(task, "id");
                    let chip = div()
                        .id(format!("event-{id}"))
                        .w_full()
                        .px(px(6.))
                        .py(px(2.))
                        .rounded(px(4.))
                        .truncate()
                        .bg(if self.selected.as_ref() == Some(&id) {
                            p.active
                        } else {
                            p.hover
                        })
                        .text_size(px(11.))
                        .line_height(px(14.))
                        .cursor_pointer()
                        .hover(|d| d.opacity(0.8))
                        .aria_label(s(task, "title"))
                        .child(s(task, "title"))
                        .on_drag(DraggedTask::new(task, p), |drag, _, _, cx| {
                            cx.new(|_| drag.clone())
                        })
                        .on_click(cx.listener(move |app, _, _, cx| {
                            cx.stop_propagation();
                            app.select(Some(id.clone()), cx)
                        }));
                    day = day.child(chip);
                }
                if tasks.len() > 3 {
                    day = day.child(
                        div()
                            .id("day-overflow")
                            .text_size(px(10.))
                            .text_color(p.tertiary)
                            .px(px(4.))
                            .truncate()
                            .child(if open {
                                "Show less".into()
                            } else {
                                format!("+{} more", tasks.len() - 3)
                            })
                            .on_click(cx.listener(move |app, _, _, cx| {
                                cx.stop_propagation();
                                app.views_state.full_day = (!open).then_some(date);
                                cx.notify()
                            })),
                    )
                }
                strip = strip.child(day);
            }
            grid = grid.child(strip)
        }
        div()
            .child(toolbar)
            .child(weekdays)
            .child(grid)
            .into_any_element()
    }

    pub(super) fn board(&self, groups: &[Section], p: Palette, cx: &Context<Self>) -> AnyElement {
        let narrow = self.views_state.size == SheetSize::Narrow;
        let mut columns = div()
            .flex()
            .items_start()
            .gap(px(16.))
            .when(narrow, |d| d.flex_col());
        for (status, name, next, label) in [
            ("open", "Open", "waiting", "Move to Waiting"),
            ("waiting", "Waiting", "open", "Move to Open"),
        ] {
            let tasks = groups
                .iter()
                .flat_map(|g| g.tasks.iter().copied())
                .filter(|t| t["status"] == status)
                .collect::<Vec<_>>();
            let mut column = div()
                .flex()
                .flex_col()
                .when(narrow, |d| d.w_full())
                .when(!narrow, |d| d.flex_1())
                .min_w_0()
                .min_h(px(144.))
                .gap(px(8.))
                .rounded(px(12.))
                .p(px(12.))
                .bg(if p.pane.a < 1. { p.hover } else { p.canvas })
                .border_1()
                .border_color(p.border)
                .drag_over::<DraggedTask>(move |d, _, _, _| d.border_color(p.blue))
                .on_drop(cx.listener(move |app, drag: &DraggedTask, _, cx| {
                    if app.task(&drag.id).is_some_and(|t| t["status"] != status) {
                        app.patch(&drag.id, json!({"status":status}), cx)
                    }
                }))
                .child(
                    line()
                        .px(px(4.))
                        .mb(px(2.))
                        .justify_between()
                        .child(caption(p).child(name))
                        .child(meta(p).child(tasks.len().to_string())),
                );
            for t in tasks {
                let id = s(t, "id");
                let key = id.clone();
                let priority = t["priority"].as_u64().unwrap_or(3);
                let tint = match priority {
                    1 => Some(p.red),
                    2 => Some(p.orange),
                    _ => None,
                };
                let mut chips = line()
                    .gap(px(6.))
                    .flex_wrap()
                    .child(badge(p, tint).child(format!("P{priority}")));
                if let Some(date) = t["scheduledDate"].as_str() {
                    chips = chips.child(badge(p, None).child(date.to_string()))
                }
                let menu = actions::task_menu(cx.weak_entity(), id.clone());
                let card = div()
                    .id(format!("card-{id}"))
                    .rounded(px(9.))
                    .p(px(12.))
                    .bg(p.surface)
                    .border_1()
                    .cursor_pointer()
                    .border_color(
                        if self.selected.as_ref() == Some(&id) || self.focused.as_ref() == Some(&id)
                        {
                            p.strong
                        } else {
                            p.border
                        },
                    )
                    .hover(move |d| d.border_color(p.strong))
                    .child(
                        line()
                            .items_start()
                            .gap(px(10.))
                            .child(checkbox(t, false, p, cx))
                            .child(title().flex_1().min_w_0().child(s(t, "title"))),
                    )
                    .child(
                        line()
                            .flex_wrap()
                            .justify_between()
                            .pl(px(28.))
                            .mt(px(8.))
                            .gap(px(4.))
                            .child(chips)
                            .child(button("move-status", p).child(label).on_click(cx.listener(
                                move |app, _, _, cx| {
                                    cx.stop_propagation();
                                    app.patch(&key, json!({"status":next}), cx)
                                },
                            ))),
                    )
                    .on_drag(DraggedTask::new(t, p), |drag, _, _, cx| {
                        cx.new(|_| drag.clone())
                    })
                    .on_click(cx.listener(move |app, _, _, cx| app.select(Some(id.clone()), cx)))
                    .context_menu(menu);
                column = column.child(card);
            }
            columns = columns.child(column);
        }
        columns.into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[::core::prelude::v1::test]
    fn month_grid_handles_leap_year_and_six_weeks() {
        for (date, len, pad) in [
            ("2024-02-01", 35, 4),
            ("2026-02-01", 28, 0),
            ("2026-08-01", 42, 6),
        ] {
            let first = date.parse::<NaiveDate>().unwrap();
            let cells = month_cells(first);
            assert_eq!(cells.len(), len);
            assert_eq!(cells[pad], Some(first));
            assert_eq!(
                cells
                    .iter()
                    .flatten()
                    .last()
                    .unwrap()
                    .succ_opt()
                    .unwrap()
                    .day(),
                1
            );
        }
    }
}
