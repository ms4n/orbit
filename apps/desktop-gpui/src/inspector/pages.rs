//! Extra Markdown tabs on a task, after Notes, as in the web inspector's
//! PageTabs. Task lists carry tab titles only; the open tab's text comes from
//! GET /api/v1/tasks/:id (kept on this device for offline use). Tab writes go
//! through the task outbox, so they queue offline. Servers without tabs leave
//! `pages` out of tasks, and the row stays hidden.
use super::*;
use markdown_editor::BlockEditor;

const MAX_PAGES: usize = 20;
const MAX_TITLE: usize = 60;
const MAX_BODY: usize = 50_000;
const SAVE_AFTER: Duration = Duration::from_millis(700);
const SUGGESTIONS: [&str; 3] = ["Plan", "Research", "Meeting notes"];

#[derive(Default)]
pub(crate) struct PagesState {
    /// The open tab; None is Notes.
    tab: Option<String>,
    /// The task in full, from GET /api/v1/tasks/:id, and the tab list it was asked for.
    detail: Value,
    asked: Option<String>,
    loading: bool,
    failed: bool,
    /// The server has no tabs (404): keep them hidden for this task.
    off: bool,
    editor: Option<(String, Entity<BlockEditorState>)>,
    dirty: bool,
    save: Option<Task<()>>,
    adding: bool,
    name: Option<Entity<InputState>>,
    rename: Option<Entity<InputState>>,
    menu: bool,
    confirm: bool,
    error: Option<String>,
    /// A tab just added, opened once the list has it.
    waiting_for: Option<String>,
}

fn summaries(t: &Value) -> Vec<Value> {
    t["pages"].as_array().cloned().unwrap_or_default()
}

/// The tab list as the list has it: a change means the text may be newer.
fn signature(t: &Value) -> String {
    summaries(t)
        .iter()
        .map(|p| format!("{}@{}", s(p, "id"), s(p, "updatedAt")))
        .collect::<Vec<_>>()
        .join(",")
}

impl Orbit {
    /// Tabs show only when the server sends them with tasks.
    pub(super) fn has_pages(&self, t: &Value) -> bool {
        t["pages"].is_array() && !self.inspector_state.pages.off
    }

    pub(super) fn page_editing(&self, window: &Window, cx: &App) -> bool {
        let pages = &self.inspector_state.pages;
        pages.editor.as_ref().is_some_and(|(_, e)| e.focus_handle(cx).is_focused(window))
            || [&pages.name, &pages.rename]
                .into_iter()
                .flatten()
                .any(|i| i.focus_handle(cx).is_focused(window))
    }

    fn page_input(
        &mut self,
        hint: &'static str,
        rename: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<InputState> {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder(hint));
        cx.subscribe_in(&input, window, move |this, input, event: &InputEvent, window, cx| {
            let text: String = input.read(cx).value().trim().chars().take(MAX_TITLE).collect();
            match event {
                InputEvent::PressEnter { .. } if rename => {
                    this.rename_page(text, cx);
                    this.inspector_state.pages.menu = false;
                    this.focus.focus(window, cx);
                    cx.notify()
                }
                InputEvent::PressEnter { .. } => this.add_page(text, cx),
                InputEvent::Change => {
                    this.inspector_state.pages.error = None;
                    cx.notify()
                }
                InputEvent::Blur if !rename && text.is_empty() => {
                    this.inspector_state.pages.adding = false;
                    cx.notify()
                }
                _ => {}
            }
        })
        .detach();
        input
    }

    /// Saves the open tab's text if it changed.
    pub(super) fn flush_page(&mut self, cx: &mut Context<Self>) {
        let pages = &mut self.inspector_state.pages;
        if !pages.dirty {
            return;
        }
        let (Some(task), Some((page, editor))) = (
            self.inspector_state.fields.as_ref().map(|f| f.id.clone()),
            pages.editor.as_ref(),
        ) else {
            return;
        };
        pages.dirty = false;
        pages.save = None;
        let page = page.clone();
        let body = editor.read(cx).source().trim_end().to_string();
        if body.chars().count() > MAX_BODY {
            self.toast("This tab is over 50,000 characters. Shorten it to save.", cx);
            return;
        }
        if let Some(row) = pages.detail["pages"]
            .as_array_mut()
            .and_then(|ps| ps.iter_mut().find(|p| p["id"] == page.as_str()))
        {
            if row["body"] == body.as_str() {
                return;
            }
            row["body"] = json!(body);
        }
        self.mutate(
            "PATCH",
            &format!("/api/v1/tasks/{task}/pages/{page}"),
            json!({"body":body}),
            cx,
        )
    }

    fn open_page(&mut self, tab: Option<String>, cx: &mut Context<Self>) {
        self.flush_page(cx);
        let pages = &mut self.inspector_state.pages;
        pages.tab = tab;
        pages.editor = None;
        pages.menu = false;
        pages.confirm = false;
        cx.notify()
    }

    fn add_page(&mut self, title: String, cx: &mut Context<Self>) {
        let Some(t) = self.selected.as_ref().and_then(|id| self.task(id)).cloned() else {
            return;
        };
        if title.is_empty() {
            return;
        }
        let taken = summaries(&t)
            .iter()
            .any(|p| s(p, "title").eq_ignore_ascii_case(&title));
        let pages = &mut self.inspector_state.pages;
        if taken {
            pages.error = Some("This task already has a tab with that name.".into());
            cx.notify();
            return;
        }
        if summaries(&t).len() >= MAX_PAGES {
            pages.error = Some("A task can have up to 20 tabs.".into());
            cx.notify();
            return;
        }
        pages.adding = false;
        pages.error = None;
        pages.waiting_for = Some(title.clone());
        self.mutate(
            "POST",
            &format!("/api/v1/tasks/{}/pages", s(&t, "id")),
            json!({"title":title}),
            cx,
        )
    }

    fn rename_page(&mut self, title: String, cx: &mut Context<Self>) {
        let (Some(t), Some(page)) = (
            self.selected.as_ref().and_then(|id| self.task(id)).cloned(),
            self.inspector_state.pages.tab.clone(),
        ) else {
            return;
        };
        let list = summaries(&t);
        let current = list.iter().find(|p| p["id"] == page.as_str()).map(|p| s(p, "title"));
        if title.is_empty() || current.as_deref() == Some(title.as_str()) {
            return;
        }
        if list
            .iter()
            .any(|p| p["id"] != page.as_str() && s(p, "title").eq_ignore_ascii_case(&title))
        {
            self.toast("This task already has a tab with that name.", cx);
            return;
        }
        self.mutate(
            "PATCH",
            &format!("/api/v1/tasks/{}/pages/{page}", s(&t, "id")),
            json!({"title":title}),
            cx,
        )
    }

    /// Moves a tab one place; only the tabs whose place changed are saved.
    fn move_page(&mut self, page: &str, by: isize, cx: &mut Context<Self>) {
        let Some(t) = self.selected.as_ref().and_then(|id| self.task(id)).cloned() else {
            return;
        };
        let mut order = summaries(&t);
        let Some(from) = order.iter().position(|p| p["id"] == page) else {
            return;
        };
        let to = from as isize + by;
        if to < 0 || to as usize >= order.len() {
            return;
        }
        let moved = order.remove(from);
        order.insert(to as usize, moved);
        for (i, p) in order.iter().enumerate() {
            if p["sortOrder"].as_i64() != Some(i as i64) {
                self.mutate(
                    "PATCH",
                    &format!("/api/v1/tasks/{}/pages/{}", s(&t, "id"), s(p, "id")),
                    json!({"sortOrder":i}),
                    cx,
                )
            }
        }
    }

    fn delete_page(&mut self, page: &str, cx: &mut Context<Self>) {
        let Some(id) = self.selected.clone() else {
            return;
        };
        self.inspector_state.pages.dirty = false;
        self.open_page(None, cx);
        self.mutate("DELETE", &format!("/api/v1/tasks/{id}/pages/{page}"), Value::Null, cx)
    }

    /// Loads the task in full when its tab text is missing or older than the list.
    fn load_detail(&mut self, t: &Value, cx: &mut Context<Self>) {
        let pages = &mut self.inspector_state.pages;
        let sig = format!("{}|{}", s(t, "id"), signature(t));
        if pages.loading || pages.asked.as_deref() == Some(sig.as_str()) {
            return;
        }
        pages.loading = true;
        pages.asked = Some(sig);
        let api = self.account_api();
        let id = s(t, "id");
        let task = cx.background_executor().spawn(async move { api.task_detail(&id) });
        let id = s(t, "id");
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |this, cx| {
                if this.selected.as_deref() != Some(id.as_str()) {
                    return;
                }
                let pages = &mut this.inspector_state.pages;
                pages.loading = false;
                match result {
                    Ok(detail) if detail.is_object() => {
                        pages.failed = false;
                        // Text being typed here stays over the server's copy.
                        let mine = pages.editor.as_ref().filter(|_| pages.dirty).map(|(p, _)| p.clone());
                        let keep = mine.and_then(|p| {
                            pages.detail["pages"]
                                .as_array()?
                                .iter()
                                .find(|r| r["id"] == p.as_str())
                                .cloned()
                        });
                        pages.detail = detail;
                        if let Some(row) = keep
                            && let Some(slot) = pages.detail["pages"]
                                .as_array_mut()
                                .and_then(|ps| ps.iter_mut().find(|r| r["id"] == row["id"]))
                        {
                            *slot = row
                        }
                    }
                    Ok(_) => pages.failed = true,
                    Err(e) if crate::data::status(&e) == Some(404) && pages.detail.is_null() => {
                        pages.off = true
                    }
                    Err(_) => pages.failed = true,
                }
                cx.notify()
            });
        })
        .detach()
    }

    fn page_editor(
        &mut self,
        page: &str,
        body: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<BlockEditorState> {
        if let Some((id, editor)) = &self.inspector_state.pages.editor
            && id == page
        {
            return editor.clone();
        }
        let editor = cx.new(|cx| {
            BlockEditorState::new(window, cx)
                .with_clipboard_policy(ClipboardPolicy::Host)
                .with_source(body)
        });
        cx.subscribe_in(&editor, window, |this, editor, event: &BlockEditorEvent, _, cx| {
            if !this
                .inspector_state
                .pages
                .editor
                .as_ref()
                .is_some_and(|(_, e)| e == editor)
            {
                return;
            }
            match event {
                BlockEditorEvent::Changed { .. } => {
                    let pages = &mut this.inspector_state.pages;
                    pages.dirty = true;
                    pages.save = Some(cx.spawn(async |this, cx| {
                        Timer::after(SAVE_AFTER).await;
                        let _ = this.update(cx, |this, cx| this.flush_page(cx));
                    }))
                }
                BlockEditorEvent::Blur => this.flush_page(cx),
                BlockEditorEvent::LinkClicked { url } => cx.open_url(url),
                BlockEditorEvent::PasteRequested { item, request } => {
                    let text = item.text();
                    editor.update(cx, |editor, cx| {
                        let _ = editor.apply_paste(request, text.as_deref(), cx);
                    });
                }
                _ => {}
            }
        })
        .detach();
        self.inspector_state.pages.editor = Some((page.to_string(), editor.clone()));
        editor
    }

    /// The tab row under the title, and the open tab's editor when it isn't Notes.
    pub(super) fn page_tabs(
        &mut self,
        t: &Value,
        p: Palette,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> (Div, Option<AnyElement>) {
        let list = summaries(t);
        let pages = &mut self.inspector_state.pages;
        // A tab made here follows the id the server gave it; one deleted
        // elsewhere falls back to Notes.
        if let Some(tab) = pages.tab.clone()
            && !list.iter().any(|p| p["id"] == tab.as_str())
        {
            match self.data["_assigned"][tab.as_str()].as_str() {
                Some(id) if list.iter().any(|p| p["id"] == id) => {
                    pages.tab = Some(id.to_string());
                    if let Some((page, _)) = &mut pages.editor {
                        *page = id.to_string()
                    }
                }
                _ => {
                    pages.tab = None;
                    pages.editor = None;
                }
            }
        }
        if let Some(title) = pages.waiting_for.clone()
            && let Some(row) = list
                .iter()
                .find(|p| s(p, "title").eq_ignore_ascii_case(&title))
        {
            pages.waiting_for = None;
            pages.tab = Some(s(row, "id"));
            pages.editor = None;
        }
        if pages.name.is_none() {
            let name = self.page_input("Tab name", false, window, cx);
            let rename = self.page_input("Tab name", true, window, cx);
            self.inspector_state.pages.name = Some(name);
            self.inspector_state.pages.rename = Some(rename);
        }
        let active = self.inspector_state.pages.tab.clone();
        let mut row_el = div().flex().flex_wrap().items_center().gap(px(6.));
        let tabs = std::iter::once((None, "Notes".to_string()))
            .chain(list.iter().map(|p| (Some(s(p, "id")), s(p, "title"))));
        let count = list.len();
        for (i, (id, title)) in tabs.enumerate() {
            let on = id == active;
            let is_page = id.is_some();
            let pick = id.clone();
            let label = title.clone();
            let mut cell = div().relative().child(
                row()
                    .id(SharedString::from(format!("task-tab-{}", id.clone().unwrap_or_default())))
                    .h(px(26.))
                    .px(px(9.))
                    .gap(px(5.))
                    .max_w(px(180.))
                    .rounded(px(7.))
                    .text_size(px(12.5))
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .map(|d| {
                        if on {
                            d.bg(p.active).text_color(p.text)
                        } else {
                            d.text_color(p.secondary)
                                .hover(move |d| d.bg(p.hover).text_color(p.text))
                        }
                    })
                    .child(div().truncate().child(title.clone()))
                    .when(on && is_page, |d| d.child(icon("ChevronDown", 12., p.tertiary)))
                    .when(on && is_page, |d| {
                        d.tooltip(|w, cx| Tooltip::new("Rename, move or delete this tab").build(w, cx))
                    })
                    .on_click(cx.listener(move |this, _, window, cx| {
                        if on && is_page {
                            let pages = &mut this.inspector_state.pages;
                            pages.menu = !pages.menu;
                            pages.confirm = false;
                            if let Some(input) = &pages.rename {
                                input.update(cx, |i, cx| {
                                    i.set_value(label.clone(), window, cx);
                                    i.focus(window, cx)
                                })
                            }
                            cx.notify()
                        } else if !on {
                            this.open_page(pick.clone(), cx)
                        }
                    })),
            );
            if on
                && is_page
                && self.inspector_state.pages.menu
                && let Some(page) = id.clone()
            {
                let place = i - 1;
                let pages = &self.inspector_state.pages;
                let rename = pages.rename.clone().unwrap();
                let mut menu = menu_box(p, 232., cx)
                    .gap(px(2.))
                    .on_mouse_down_out(cx.listener(|this, _, window, cx| {
                        let text: String = this
                            .inspector_state
                            .pages
                            .rename
                            .as_ref()
                            .map(|i| i.read(cx).value().trim().chars().take(MAX_TITLE).collect())
                            .unwrap_or_default();
                        this.rename_page(text, cx);
                        this.inspector_state.pages.menu = false;
                        let _ = window;
                        cx.notify()
                    }))
                    .child(
                        div()
                            .mb(px(4.))
                            .px(px(8.))
                            .h(px(28.))
                            .flex()
                            .items_center()
                            .rounded(px(7.))
                            .border_1()
                            .border_color(p.border)
                            .bg(p.surface)
                            .child(text_field(&rename, "Tab name")),
                    );
                if place > 0 {
                    let page = page.clone();
                    menu = menu.child(
                        option_row("tab-left", p)
                            .child(icon("ChevronLeft", 14., p.secondary))
                            .child("Move left")
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.inspector_state.pages.menu = false;
                                this.move_page(&page, -1, cx)
                            })),
                    )
                }
                if place + 1 < count {
                    let page = page.clone();
                    menu = menu.child(
                        option_row("tab-right", p)
                            .child(icon("ChevronRight", 14., p.secondary))
                            .child("Move right")
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.inspector_state.pages.menu = false;
                                this.move_page(&page, 1, cx)
                            })),
                    )
                }
                let confirm = pages.confirm;
                menu = menu.child(
                    div().mt(px(4.)).pt(px(4.)).border_t_1().border_color(p.border).child(
                        if confirm {
                            column()
                                .gap(px(6.))
                                .child(
                                    div()
                                        .px(px(4.))
                                        .text_size(px(12.))
                                        .text_color(p.secondary)
                                        .child(format!("Delete “{title}” and its notes?")),
                                )
                                .child(
                                    row()
                                        .gap(px(6.))
                                        .child(
                                            button("tab-delete-cancel", p)
                                                .flex_1()
                                                .justify_center()
                                                .bg(p.hover)
                                                .text_size(px(12.5))
                                                .child("Cancel")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.inspector_state.pages.confirm = false;
                                                    cx.notify()
                                                })),
                                        )
                                        .child(
                                            button("tab-delete-yes", p)
                                                .flex_1()
                                                .justify_center()
                                                .bg(p.red)
                                                .text_color(white())
                                                .text_size(px(12.5))
                                                .child("Delete")
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.delete_page(&page, cx)
                                                })),
                                        ),
                                )
                                .into_any_element()
                        } else {
                            option_row("tab-delete", p)
                                .text_color(p.red)
                                .child(icon("Trash2", 14., p.red))
                                .child("Delete tab")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.inspector_state.pages.confirm = true;
                                    cx.notify()
                                }))
                                .into_any_element()
                        },
                    ),
                );
                cell = cell.child(popover(menu, false))
            }
            row_el = row_el.child(cell)
        }
        let pages = &self.inspector_state.pages;
        if pages.adding {
            row_el = row_el.child(
                div()
                    .w(px(140.))
                    .h(px(26.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .rounded(px(7.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface)
                    .child(text_field(pages.name.as_ref().unwrap(), "New tab name")),
            )
        } else if count < MAX_PAGES {
            row_el = row_el.child(
                tool("add-task-tab", "Add a tab", p)
                    .h(px(26.))
                    .min_w(px(26.))
                    .child(icon("Plus", 14., p.secondary))
                    .on_click(cx.listener(|this, _, window, cx| {
                        let pages = &mut this.inspector_state.pages;
                        pages.adding = true;
                        pages.error = None;
                        if let Some(input) = &pages.name {
                            input.update(cx, |i, cx| {
                                i.set_value("", window, cx);
                                i.focus(window, cx)
                            })
                        }
                        cx.notify()
                    })),
            )
        }
        let mut head = column().gap(px(6.)).child(row_el);
        if pages.adding {
            let used: Vec<String> = list.iter().map(|p| s(p, "title").to_lowercase()).collect();
            let mut hints = div().flex().flex_wrap().gap(px(6.));
            for hint in SUGGESTIONS.iter().filter(|h| !used.contains(&h.to_lowercase())) {
                hints = hints.child(
                    row()
                        .id(SharedString::from(format!("tab-hint-{hint}")))
                        .px(px(8.))
                        .py(px(2.))
                        .rounded(px(6.))
                        .text_size(px(12.))
                        .text_color(p.text)
                        .bg(p.hover)
                        .hover(move |d| d.bg(p.active))
                        .cursor_pointer()
                        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
                        .child(*hint)
                        .on_click(cx.listener(move |this, _, _, cx| this.add_page(hint.to_string(), cx))),
                )
            }
            head = head.child(hints)
        }
        if let Some(error) = &pages.error {
            head = head.child(div().text_size(px(12.)).text_color(p.red).child(error.clone()))
        }

        // The open tab's text.
        let Some(page) = active else {
            return (head, None);
        };
        self.load_detail(t, cx);
        let pages = &self.inspector_state.pages;
        let body = pages.detail["pages"]
            .as_array()
            .and_then(|ps| ps.iter().find(|r| r["id"] == page.as_str()))
            .map(|r| s(r, "body"));
        let Some(body) = body.or_else(|| page.starts_with("local-").then(String::new)) else {
            let text = if pages.failed && !pages.loading {
                "Can't load this tab right now."
            } else {
                "Loading…"
            };
            return (
                head,
                Some(
                    div()
                        .px(px(4.))
                        .py(px(12.))
                        .text_size(px(12.))
                        .text_color(p.tertiary)
                        .child(text)
                        .into_any_element(),
                ),
            );
        };
        let editor = self.page_editor(&page, &body, window, cx);
        let focused = editor.focus_handle(cx).is_focused(window);
        let empty = editor.read(cx).source().trim().is_empty();
        let height = (self.prefs["notesHeight"].as_f64().unwrap_or(240.) as f32).clamp(120., 900.);
        let account = s(&self.data["user"], "email");
        let view = column()
            .relative()
            .flex_shrink_0()
            .rounded(px(10.))
            .bg(p.surface)
            .border_1()
            .border_color(if focused { p.strong } else { p.border })
            .child(
                div()
                    .id(("task-page", editor.entity_id()))
                    .relative()
                    .min_h(px(height))
                    .when(empty && !focused, |el| {
                        el.child(
                            div()
                                .absolute()
                                .top(px(10.))
                                .left(px(14.))
                                .text_size(px(13.5))
                                .line_height(px(20.25))
                                .text_color(p.tertiary)
                                .child("Write it down in Markdown"),
                        )
                    })
                    .child(
                        BlockEditor::new(&editor)
                            .image_source(attachments::resolve_image(self.account_api(), account))
                            .min_h(px(height))
                            .w_full()
                            .px(px(14.))
                            .pt(px(10.))
                            .pb(px(20.))
                            .text_size(px(13.5))
                            .line_height(px(20.25)),
                    ),
            );
        (head, Some(view.into_any_element()))
    }
}
