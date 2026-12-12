use super::*;
use gpui_component::{
    Icon, Side, Sizable,
    button::{Button, ButtonVariants},
    menu::{DropdownMenu, PopupMenu, PopupMenuItem as Item},
};
fn glyph(name: &str) -> Icon {
    Icon::default().path(format!("orbit/{name}.svg"))
}

#[derive(Clone)]
struct TargetTask {
    orbit: WeakEntity<Orbit>,
    id: Option<String>,
}
impl TargetTask {
    fn patch(&self, item: Item, patch: Value) -> Item {
        let target = self.clone();
        item.on_click(move |_, _, cx| {
            let _ = target.orbit.update(cx, |app, cx| {
                if let Some(id) = &target.id {
                    app.patch(id, patch.clone(), cx)
                } else {
                    app.bulk(patch.clone(), cx)
                }
            });
        })
    }
    fn choices(&self, mut menu: PopupMenu, projects: bool, cx: &App) -> PopupMenu {
        let Some(app) = self.orbit.upgrade() else {
            return menu;
        };
        let app = app.read(cx);
        menu = menu.check_side(Side::Right);
        let task = self.id.as_ref().and_then(|id| app.task(id));
        if projects {
            menu = menu.min_w(px(180.)).max_h(px(300.)).scrollable(true).item(
                self.patch(
                    Item::new("Inbox")
                        .icon(glyph("Inbox"))
                        .checked(task.is_some_and(|t| t["projectId"].is_null())),
                    json!({"projectId":null,"sectionId":null}),
                ),
            );
            let projects = items(&app.data, "projects");
            if !projects.is_empty() {
                menu = menu.separator()
            }
            for pr in projects {
                let checked = task.is_some_and(|t| t["projectId"] == pr["id"]);
                let item = Item::new(s(pr, "name"))
                    .checked(checked)
                    .icon(glyph("Circle").text_color(app.palette(cx).tint(field(pr, "color"))));
                menu = menu.item(self.patch(item, json!({"projectId":pr["id"],"sectionId":null})));
            }
        } else {
            let p = app.palette(cx);
            for (n, name, tint) in [
                (1, "Urgent", p.red),
                (2, "High", p.orange),
                (3, "Normal", p.secondary),
                (4, "Low", p.tertiary),
            ] {
                let item = Item::new(format!("P{n} · {name}"))
                    .icon(glyph("Circle").text_color(tint))
                    .checked(task.is_some_and(|t| t["priority"] == n));
                menu = menu.item(self.patch(item, json!({"priority":n})));
            }
        }
        menu
    }
}

pub(super) fn task_menu(
    orbit: WeakEntity<Orbit>,
    id: String,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static {
    move |mut menu, window, cx| {
        let Some(entity) = orbit.upgrade() else {
            return menu;
        };
        let scheduled = entity
            .read(cx)
            .task(&id)
            .and_then(|t| t["scheduledDate"].as_str())
            .map(str::to_owned);
        let target = TargetTask {
            orbit: orbit.clone(),
            id: Some(id.clone()),
        };
        let action = |label: &str, callback: fn(&mut Orbit, &str, &mut Context<Orbit>)| {
            let id = id.clone();
            let orbit = orbit.clone();
            Item::new(label.to_string()).on_click(move |_, _, cx| {
                let _ = orbit.update(cx, |app, cx| callback(app, &id, cx));
            })
        };
        menu = menu
            .check_side(Side::Right)
            .min_w(px(200.))
            .item(action("Open", |app, id, cx| {
                app.select(Some(id.into()), cx)
            }))
            .item(action("Complete", Orbit::complete).icon(glyph("Check")))
            .separator();
        for (label, days, name) in [
            ("Today", 0, "Sun"),
            ("Tomorrow", 1, "CalendarDays"),
            ("Next week", 7, "Calendar"),
        ] {
            let date = (local_date() + Days::new(days)).to_string();
            let item = Item::new(label)
                .icon(glyph(name))
                .checked(scheduled.as_ref() == Some(&date));
            menu = menu.item(target.patch(item, json!({"scheduledDate":date})));
        }
        if scheduled.is_some() {
            menu = menu.item(target.patch(Item::new("Remove date"), json!({"scheduledDate":null})))
        }
        let priority = target.clone();
        menu.separator()
            .submenu_with_icon(
                Some(glyph("Flag")),
                "Priority",
                window,
                cx,
                move |menu, _, cx| priority.choices(menu, false, cx),
            )
            .submenu_with_icon(
                Some(glyph("Folder")),
                "Move to",
                window,
                cx,
                move |menu, _, cx| target.choices(menu, true, cx),
            )
            .separator()
            .item(
                action("Delete", Orbit::delete_task)
                    .icon(glyph("Trash2"))
                    .danger(),
            )
    }
}

impl Orbit {
    fn bulk(&mut self, mut patch: Value, cx: &mut Context<Self>) {
        // The bulk endpoint validates up to 100 task ids per request.
        patch.as_object_mut().unwrap().remove("sectionId");
        let ids = self.multi.drain().collect::<Vec<_>>();
        for batch in ids.chunks(100) {
            self.mutate(
                "POST",
                "/api/v1/tasks/bulk",
                json!({"taskIds":batch,"patch":patch}),
                cx,
            );
        }
        cx.notify();
    }
    pub(super) fn bulk_bar(&self, p: Palette, cx: &Context<Self>) -> Div {
        let menu = |name: &'static str, projects: bool| {
            let target = TargetTask {
                orbit: cx.weak_entity(),
                id: None,
            };
            Button::new(name)
                .ghost()
                .small()
                .label(name)
                .dropdown_menu(move |menu, _, cx| target.choices(menu, projects, cx))
        };
        let schedule = |name: &'static str, days: u64| {
            button(name, p)
                .when(days == 0, |d| d.child(icon("Calendar", 14., p.secondary)))
                .child(name)
                .on_click(cx.listener(move |app, _, _, cx| {
                    app.bulk(
                        json!({"scheduledDate":(local_date()+Days::new(days)).to_string()}),
                        cx,
                    );
                }))
        };
        line()
            .absolute()
            .left_0()
            .right_0()
            .bottom(px(20.))
            .justify_center()
            .child(
                line()
                    .mx(px(4.))
                    .flex_wrap()
                    .justify_center()
                    .px(px(12.))
                    .py(px(6.))
                    .gap(px(4.))
                    .shadow_lg()
                    .rounded(px(22.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.elevated)
                    .text_size(px(12.))
                    .child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .mr(px(4.))
                            .child(format!("{} selected", self.multi.len())),
                    )
                    .child(div().w(px(1.)).h(px(16.)).bg(p.strong))
                    .child(schedule("Today", 0))
                    .child(schedule("Tomorrow", 1))
                    .child(menu("Move…", true))
                    .child(menu("Priority…", false))
                    .child(
                        button("delete-selected", p)
                            .aria_label("Delete selected")
                            .child(icon("Trash2", 14., p.red))
                            .on_click(
                                cx.listener(|app, _, _, cx| app.bulk(json!({"delete":true}), cx)),
                            ),
                    )
                    .child(
                        button("clear-selected", p)
                            .aria_label("Clear selection")
                            .child(icon("X", 14., p.secondary))
                            .on_click(cx.listener(|app, _, _, cx| {
                                app.multi.clear();
                                cx.notify()
                            })),
                    ),
            )
    }
    pub(super) fn history_message(&self, p: Palette, cx: &Context<Self>) -> Option<AnyElement> {
        let state = &self.views_state;
        if let Some(err) = &state.load_error {
            return Some(
                meta(p)
                    .gap(px(8.))
                    .py(px(8.))
                    .child(err.clone())
                    .child(
                        button("history-retry", p)
                            .child("Retry")
                            .on_click(cx.listener(|app, _, _, cx| {
                                app.views_state.invalidate();
                                cx.notify()
                            })),
                    )
                    .into_any_element(),
            );
        }
        if !state.history.is_empty() {
            return None;
        }
        let trash = self.route == "trash";
        let message = match (state.pending, trash) {
            (true, true) => "Loading deleted tasks…",
            (true, false) => "Loading completed tasks…",
            (_, true) => "Trash is empty.",
            (_, false) => "No completed tasks yet.",
        };
        Some(
            meta(p)
                .py(px(if trash { 56. } else { 8. }))
                .when(trash, |d| d.justify_center().text_size(px(14.)))
                .child(message)
                .into_any_element(),
        )
    }
    pub(super) fn trash_rows(&self, p: Palette, cx: &Context<Self>) -> Vec<AnyElement> {
        if let Some(message) = self.history_message(p, cx) {
            return vec![message];
        }
        self.views_state
            .history
            .iter()
            .map(|t| {
                let id = s(t, "id");
                let restore = id.clone();
                line()
                    .mb(px(8.))
                    .gap(px(6.))
                    .rounded(px(9.))
                    .border_1()
                    .border_color(p.border)
                    .px(px(12.))
                    .py(px(10.))
                    .child(
                        title()
                            .flex_1()
                            .truncate()
                            .line_through()
                            .text_color(p.secondary)
                            .child(s(t, "title")),
                    )
                    .child(
                        button(format!("restore-{id}"), p)
                            .bg(p.hover)
                            .child(icon("RotateCcw", 14., p.secondary))
                            .child("Restore")
                            .on_click(cx.listener(move |app, _, _, cx| {
                                app.mutate(
                                    "POST",
                                    &format!("/api/v1/tasks/{restore}/restore"),
                                    Value::Null,
                                    cx,
                                )
                            })),
                    )
                    .child(
                        button(format!("purge-{id}"), p)
                            .aria_label("Delete permanently")
                            .child(icon("Trash2", 14., p.red))
                            .on_click(cx.listener(move |app, _, _, cx| {
                                app.mutate(
                                    "DELETE",
                                    &format!("/api/v1/tasks/{id}/permanent"),
                                    Value::Null,
                                    cx,
                                )
                            })),
                    )
                    .into_any_element()
            })
            .collect()
    }
}
