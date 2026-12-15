use super::*;
use attachments::{Upload, pasted_files, resolve_image};
use markdown_editor::{
    BlockEditor, BlockEditorModel, BlockId, BlockKind, BlockSelection, EditorCommand as Cmd,
    MarkKind, MarkState, TableEdit,
};

// GPUI Kit gives rich text document defaults. Match Orbit's much denser
// notes surface, keeping the theme adapter's code and selection colors.
pub(super) fn install_typography(p: Palette, cx: &mut App) {
    use gpui_base::{TextViewDefaults, text::editor_host::RenderContext};
    let base = RenderContext::from_app(cx);
    if base.style().paragraph_gap() == rems(0.25) && base.style().foreground() == p.text {
        return;
    }
    let style = base
        .style()
        .clone()
        .with_foreground(p.text)
        .with_muted_foreground(p.secondary)
        .with_border(p.border)
        .with_link(p.orange)
        .with_list_style(StyleRefinement::default().text_color(p.strong))
        .with_paragraph_gap(rems(0.25))
        .with_heading(|level| {
            let (size, height, weight) = match level {
                1 => (20., 25., FontWeight::BOLD),
                2 => (16., 21., FontWeight::SEMIBOLD),
                _ => (14., 19., FontWeight::SEMIBOLD),
            };
            StyleRefinement::default()
                .text_size(px(size))
                .line_height(px(height))
                .font_weight(weight)
        })
        .with_table(StyleRefinement::default().rounded(px(4.)))
        .with_table_head(
            StyleRefinement::default()
                .bg(p.hover)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.text),
        )
        .with_table_cell(
            StyleRefinement::default()
                .px(px(8.))
                .py(px(5.))
                .text_size(px(13.)),
        );
    TextViewDefaults::global(cx).with_style(style).install(cx);
}

const GRIP_ICON: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="black" stroke-width="1.3" stroke-linecap="round"><path d="M12.5 7.5 7.5 12.5M12.5 10.5l-2 2"/></svg>"#;

struct Grip;
impl Render for Grip {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
    }
}

fn ancestor(model: &BlockEditorModel, test: impl Fn(BlockKind) -> bool) -> Option<BlockId> {
    let mut block = model.document().block(match model.selection() {
        BlockSelection::Text { head, .. } => head.block,
        BlockSelection::Blocks { head, .. } | BlockSelection::Cells { head, .. } => *head,
    })?;
    loop {
        if test(block.kind()) {
            return Some(block.id());
        }
        block = block.parent()?;
    }
}

fn menu_action(
    name: &'static str,
    cmd: Cmd,
    active: bool,
    p: Palette,
    cx: &Context<Orbit>,
) -> Stateful<Div> {
    option_row(name, p)
        .h(px(32.))
        .when(active, |el| el.bg(p.active))
        .child(name)
        .on_click(
            cx.listener(move |this, _, window, cx| this.note_command(cmd.clone(), window, cx)),
        )
}

fn format_menu(model: &BlockEditorModel, p: Palette, cx: &Context<Orbit>) -> Div {
    let mut menu = menu_box(p, 220., cx);
    for (label, level, size) in [
        ("Title", 1, 17.),
        ("Heading", 2, 15.),
        ("Subheading", 3, 13.),
        ("Body", 0, 13.),
    ] {
        let kind = if level == 0 {
            BlockKind::Paragraph
        } else {
            BlockKind::Heading { level }
        };
        menu = menu.child(
            menu_action(
                label,
                Cmd::SetBlockKind(kind),
                model.block_kind_at_caret() == Some(kind),
                p,
                cx,
            )
            .text_size(px(size))
            .when(level != 0, |v| {
                v.font_weight(if level == 1 {
                    FontWeight::BOLD
                } else {
                    FontWeight::SEMIBOLD
                })
            }),
        );
    }
    let mut marks = row()
        .gap(px(4.))
        .border_t_1()
        .border_color(p.border)
        .pt(px(6.))
        .mt(px(6.));
    for (glyph, kind, hint) in [
        ("B", MarkKind::Bold, "Bold"),
        ("I", MarkKind::Italic, "Italic"),
        ("U", MarkKind::Underline, "Underline"),
        ("S", MarkKind::Strikethrough, "Strikethrough"),
    ] {
        marks = marks.child(
            menu_action(
                glyph,
                Cmd::ToggleMark(kind),
                model.mark_state(kind) == MarkState::On,
                p,
                cx,
            )
            .flex_1()
            .justify_center()
            .text_size(px(14.))
            .tooltip(move |w, c| Tooltip::new(hint).build(w, c))
            .when(kind == MarkKind::Bold, |el| {
                el.font_weight(FontWeight::BOLD)
            })
            .when(kind == MarkKind::Italic, |el| el.italic())
            .when(kind == MarkKind::Underline, |el| el.underline())
            .when(kind == MarkKind::Strikethrough, |el| el.line_through()),
        );
    }
    menu.child(marks).child(
        row()
            .gap(px(4.))
            .border_t_1()
            .border_color(p.border)
            .pt(px(4.))
            .mt(px(4.))
            .children(
                [("– Dashed", false), ("1. Numbered", true)].map(|(name, ordered)| {
                    let active =
                        ancestor(model, |kind| kind == BlockKind::List { ordered }).is_some();
                    menu_action(name, Cmd::ToggleList { ordered }, active, p, cx)
                        .flex_1()
                        .justify_center()
                }),
            ),
    )
}

fn table_menu(p: Palette, cx: &Context<Orbit>) -> Div {
    menu_box(p, 200., cx)
        .children(
            [
                ("Add row", TableEdit::AddRowBelow),
                ("Add column", TableEdit::AddColumnRight),
                ("Delete row", TableEdit::RemoveRow),
                ("Delete column", TableEdit::RemoveColumn),
            ]
            .map(|(name, edit)| menu_action(name, Cmd::EditTable(edit), false, p, cx)),
        )
        .child(
            option_row("remove-table", p)
                .h(px(32.))
                .text_color(p.red)
                .child("Delete table")
                .on_click(cx.listener(|this, _, w, cx| {
                    if let Some(f) = &this.inspector_state.fields {
                        let Some(id) =
                            ancestor(f.editor.read(cx).model(), |kind| kind == BlockKind::Table)
                        else {
                            return;
                        };
                        let result = f.editor.update(cx, |e, cx| {
                            e.set_selection(
                                BlockSelection::Blocks {
                                    anchor: id,
                                    head: id,
                                },
                                cx,
                            )
                        });
                        if result.is_ok() {
                            this.note_command(Cmd::DeleteSelection, w, cx)
                        }
                    }
                })),
        )
}

impl Orbit {
    fn note_command(&mut self, cmd: Cmd, window: &mut Window, cx: &mut Context<Self>) {
        self.close_picker(cx);
        if let Some(f) = &self.inspector_state.fields {
            let result = f.editor.update(cx, |editor, cx| {
                let applied = editor.run(cmd, cx);
                editor.focus(window, cx);
                applied
            });
            if result.is_err() {
                self.toast("This format isn’t available at the cursor.", cx)
            }
        }
    }

    pub(super) fn set_link(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(f) = &self.inspector_state.fields {
            let url = f.link.read(cx).value();
            let url = url.trim();
            f.editor.update(cx, |editor, cx| {
                editor.set_link((!url.is_empty()).then_some(url), cx);
                editor.focus(w, cx);
            });
        }
        self.close_picker(cx);
    }

    pub(super) fn note_event(
        &mut self,
        editor: &Entity<BlockEditorState>,
        event: &BlockEditorEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            BlockEditorEvent::Changed { .. } => {
                let fields = self.inspector_state.fields.as_mut().unwrap();
                fields.dirty = true;
                fields.save = Some(cx.spawn(async |this, cx| {
                    cx.background_executor()
                        .timer(Duration::from_millis(150))
                        .await;
                    let _ = this.update(cx, |this, cx| this.persist_draft(cx));
                    cx.background_executor()
                        .timer(Duration::from_millis(550))
                        .await;
                    let _ = this.update(cx, |this, cx| this.save_notes(cx));
                }));
            }
            BlockEditorEvent::SelectionChanged | BlockEditorEvent::Focus => {}
            BlockEditorEvent::Blur => self.save_notes(cx),
            BlockEditorEvent::LinkClicked { url } => self.open_note_link(url, cx),
            BlockEditorEvent::EditLinkRequested { url } => {
                let fields = self.inspector_state.fields.as_ref().unwrap();
                self.inspector_state.menu = Some("link");
                fields.link.update(cx, |i, cx| {
                    i.set_value(url.clone().unwrap_or_default(), window, cx);
                    i.focus(window, cx);
                });
            }
            BlockEditorEvent::PasteRequested { item, request } => {
                let files = pasted_files(item);
                editor.update(cx, |editor, cx| {
                    let text = if files.is_empty() { item.text() } else { None };
                    let _ = editor.apply_paste(request, text.as_deref(), cx);
                });
                if !files.is_empty() {
                    self.upload_to_notes(files, cx)
                }
            }
            _ => return,
        };
        cx.notify()
    }

    fn persist_draft(&mut self, cx: &mut Context<Self>) {
        let Some(f) = self.inspector_state.fields.as_ref().filter(|f| f.dirty) else {
            return;
        };
        let data =
            json!({"base":s(&f.previous,"description"),"text":f.editor.read(cx).source().trim()});
        if let Err(e) = self.api.for_account(&f.account).save_draft(&f.id, &data) {
            self.toast(format!("Couldn’t save local note draft · {e}"), cx)
        }
    }

    pub(super) fn restore_draft(&mut self, cx: &mut Context<Self>) {
        let Some(f) = self.inspector_state.fields.as_mut() else {
            return;
        };
        let api = self.api.for_account(&f.account);
        let Ok(draft) = api.draft(&f.id) else { return };
        let Some(text) = draft["text"].as_str() else {
            return;
        };
        let current = s(&f.previous, "description");
        if current.trim() == text {
            let _ = api.save_draft(&f.id, &Value::Null);
        } else if current == draft["base"]
            && f.editor.update(cx, |e, cx| e.set_source(text, cx)).is_ok()
        {
            f.dirty = true;
            self.toast("Recovered unsaved notes.", cx);
        } else {
            // Keep the server version open. Offer recovery without overwriting another device's edit.
            f.recovery = Some(text.to_owned());
        }
    }

    pub(super) fn save_notes(&mut self, cx: &mut Context<Self>) {
        let Some(f) = self.inspector_state.fields.as_mut().filter(|f| f.dirty) else {
            return;
        };
        if f.account != s(&self.data["user"], "email") {
            return;
        }
        f.save = None;
        let md = f.editor.read(cx).source().trim().to_owned();
        let id = f.id.clone();
        let changed = s(&f.previous, "description").trim() != md;
        let base = f.previous["description"].clone();
        let version = f.previous["version"].clone();
        if changed {
            self.persist_draft(cx)
        }
        if md.encode_utf16().count() > 10_000 {
            self.toast("This note exceeds 10,000 characters. A local draft was kept. Shorten the note to sync.",cx);
            return;
        }
        if let Some(f) = &mut self.inspector_state.fields {
            f.dirty = false;
            if !changed {
                let _ = self
                    .api
                    .for_account(&f.account)
                    .save_draft(&id, &Value::Null);
            }
        }
        if changed {
            let mut patch = json!({"description":(!md.is_empty()).then_some(md)});
            // A local change to a different field may have advanced the
            // task version. Only reuse it when the note itself is unchanged.
            if self.task(&id).is_some_and(|t| t["description"] != base) {
                patch["version"] = version;
            }
            self.patch(&id, patch, cx)
        }
    }

    fn toolbar(&self, f: &Fields, p: Palette, cx: &Context<Self>) -> Div {
        let model = f.editor.read(cx).model();
        let in_table = ancestor(model, |k| k == BlockKind::Table).is_some();
        let in_task = ancestor(model, |k| {
            matches!(k, BlockKind::ListItem { checked: Some(_) })
        })
        .is_some();
        let highlighted = model.mark_state(MarkKind::Highlight) == MarkState::On;
        let active = self.inspector_state.menu;
        row()
            .px(px(6.))
            .py(px(4.))
            .gap(px(2.))
            .border_b_1()
            .border_color(p.border)
            .flex_shrink_0()
            .child(
                div()
                    .relative()
                    .child(
                        tool("format-note", "Format", p)
                            .font_weight(FontWeight::MEDIUM)
                            .child("Aa")
                            .when(active == Some("format"), |b| b.bg(p.active))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.inspector_state.menu = Some("format");
                                cx.notify()
                            })),
                    )
                    .when(active == Some("format"), |el| {
                        el.child(popover(format_menu(model, p, cx), false))
                    }),
            )
            .child(
                tool("checklist-note", "Checklist", p)
                    .when(in_task, |b| b.bg(p.active))
                    .child(icon(
                        "ListChecks",
                        16.,
                        if in_task { p.text } else { p.secondary },
                    ))
                    .on_click(
                        cx.listener(|this, _, w, cx| this.note_command(Cmd::ToggleTask, w, cx)),
                    ),
            )
            .child(
                div()
                    .relative()
                    .child(
                        tool("table-note", "Table", p)
                            .when(in_table, |b| b.bg(p.active))
                            .child(icon(
                                "Table2",
                                16.,
                                if in_table { p.text } else { p.secondary },
                            ))
                            .on_click(cx.listener(move |this, _, w, cx| {
                                if in_table {
                                    this.inspector_state.menu = Some("table");
                                    cx.notify()
                                } else {
                                    this.note_command(Cmd::InsertTable { rows: 3, cols: 3 }, w, cx)
                                }
                            })),
                    )
                    .when(active == Some("table"), |el| {
                        el.child(popover(table_menu(p, cx), false))
                    }),
            )
            .child(
                tool("highlight-note", "Highlight", p)
                    .when(highlighted, |b| b.bg(p.active))
                    .child(icon(
                        "Highlighter",
                        16.,
                        if highlighted { p.text } else { p.secondary },
                    ))
                    .on_click(cx.listener(|this, _, w, cx| {
                        this.note_command(Cmd::ToggleMark(MarkKind::Highlight), w, cx)
                    })),
            )
            .child(
                tool("attach-note", "Attach a file", p)
                    .child(icon(
                        if f.uploading > 0 {
                            "Loader2"
                        } else {
                            "Paperclip"
                        },
                        16.,
                        p.secondary,
                    ))
                    .on_click(cx.listener(|this, _, _, cx| this.choose_files(cx))),
            )
            .when(active == Some("link"), |bar| {
                bar.child(
                    div().relative().child(popover(
                        menu_box(p, 230., cx).child(
                            row()
                                .gap(px(4.))
                                .child(
                                    div()
                                        .min_w_0()
                                        .flex_1()
                                        .child(text_field(&f.link, "Link URL")),
                                )
                                .child(
                                    tool("apply-link", "Apply link", p)
                                        .child(icon("Check", 14., p.blue))
                                        .on_click(
                                            cx.listener(|this, _, w, cx| this.set_link(w, cx)),
                                        ),
                                ),
                        ),
                        true,
                    )),
                )
            })
    }

    pub(super) fn notes(&self, f: &Fields, p: Palette, window: &Window, cx: &Context<Self>) -> Div {
        let height = (self.prefs["notesHeight"].as_f64().unwrap_or(240.) as f32).clamp(120., 900.);
        let focused = f.editor.focus_handle(cx).is_focused(window);
        let empty = f.editor.read(cx).source().trim().is_empty();
        let api = self.api.for_account(&f.account);
        let editor = BlockEditor::new(&f.editor)
            .image_source(resolve_image(api, f.account.clone()))
            .min_h(px(height))
            .w_full()
            .px(px(14.))
            .pt(px(10.))
            .pb(px(20.))
            .text_size(px(13.5))
            .line_height(px(20.25));
        column()
            .relative()
            .flex_shrink_0()
            .rounded(px(10.))
            .bg(p.surface)
            .border_1()
            .border_color(if focused { p.strong } else { p.border })
            .on_drop(cx.listener(|this, paths: &ExternalPaths, _, cx| {
                this.upload_to_notes(paths.0.iter().cloned().map(Upload::File).collect(), cx);
            }))
            .child(self.toolbar(f, p, cx))
            .when(f.recovery.is_some(), |v| {
                v.child(
                    row()
                        .gap(px(4.))
                        .px(px(8.))
                        .text_size(px(12.))
                        .bg(p.hover)
                        .child("Unsaved draft")
                        .child(
                            tool("copy-draft", "Copy recovered notes", p)
                                .child("Copy")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    if let Some(text) = this
                                        .inspector_state
                                        .fields
                                        .as_ref()
                                        .and_then(|f| f.recovery.as_ref())
                                    {
                                        cx.write_to_clipboard(ClipboardItem::new_string(
                                            text.clone(),
                                        ));
                                        this.toast("Draft copied", cx)
                                    }
                                })),
                        )
                        .child(
                            tool("hide-draft", "Dismiss draft", p)
                                .child("Dismiss")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    if let Some(f) = this.inspector_state.fields.as_mut() {
                                        f.recovery = None;
                                        let _ = this
                                            .api
                                            .for_account(&f.account)
                                            .save_draft(&f.id, &Value::Null);
                                        cx.notify();
                                    }
                                })),
                        ),
                )
            })
            .child(
                div()
                    .id(("notes", f.editor.entity_id()))
                    .relative()
                    .h(px(height))
                    .overflow_y_scroll()
                    .track_scroll(&f.scroll)
                    .when(empty && !focused, |el| {
                        el.child(div().absolute().top(px(10.)).left(px(14.)).right(px(14.))
                    .text_size(px(13.5)).line_height(px(20.25)).text_color(p.tertiary)
                    .child("Notes, context or links…  Type - for a list, [ ] for a checklist"))
                    })
                    .child(editor),
            )
            .child(
                row()
                    .id("resize-notes")
                    .absolute()
                    .bottom(px(2.))
                    .right(px(2.))
                    .size(px(16.))
                    .cursor(CursorStyle::ResizeUpDown)
                    .group("notes-grip")
                    .child(
                        svg()
                            .size(px(16.))
                            .text_color(p.tertiary.opacity(0.55))
                            .group_hover("notes-grip", move |v| v.text_color(p.tertiary))
                            .data(GRIP_ICON),
                    )
                    .tooltip(|w, cx| {
                        Tooltip::new("Resize notes · Double-click to reset").build(w, cx)
                    })
                    .on_drag(Grip, |_, _, _, cx| cx.new(|_| Grip))
                    .on_drag_move(
                        cx.listener(move |this, event: &DragMoveEvent<Grip>, _, cx| {
                            let delta: f32 =
                                (event.event.position.y - event.bounds.center().y).into();
                            this.prefs["notesHeight"] = json!((height + delta).clamp(120., 900.));
                            cx.notify()
                        }),
                    )
                    .on_mouse_up(
                        MouseButton::Left,
                        cx.listener(|this, _, _, _| this.save_prefs()),
                    )
                    .on_mouse_up_out(
                        MouseButton::Left,
                        cx.listener(|this, _, _, cx| {
                            if cx.has_active_drag() {
                                this.save_prefs()
                            }
                        }),
                    )
                    .on_click(cx.listener(|this, e: &ClickEvent, _, cx| {
                        if e.click_count() == 2 {
                            this.prefs["notesHeight"] = json!(240.);
                            this.save_prefs();
                            cx.notify()
                        }
                    })),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[::core::prelude::v1::test]
    fn native_editor_serializes_orbit_tasks_and_tables() {
        let source = "# Plan\n\n- [x] **done**\n- [ ] next\n\n| A | B |\n| --- | --- |\n| 1 | 2 |";
        let mut editor = BlockEditorModel::from_markdown(source, Default::default()).unwrap();
        let saved = editor.source();
        assert!(
            saved.contains("**done**")
                && saved.contains("[x]")
                && saved.contains("[ ]")
                && saved.contains("|"),
            "{saved}"
        );
        let cell = editor
            .document()
            .leaves()
            .find(|b| b.text() == Some("1"))
            .unwrap()
            .id();
        editor
            .set_selection(BlockSelection::caret(markdown_editor::BlockPosition::new(
                cell, 0,
            )))
            .unwrap();
        assert!(ancestor(&editor, |k| k == BlockKind::Table).is_some());
        editor
            .run(Cmd::EditTable(TableEdit::AddColumnRight))
            .unwrap();
        assert_ne!(editor.source(), saved);
        editor.undo();
        assert_eq!(editor.source(), saved);
    }
}
