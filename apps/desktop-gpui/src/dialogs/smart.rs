use super::*;
const FIELDS: [(&str, &str); 9] = [
    ("priority", "Priority"),
    ("status", "Status"),
    ("projectId", "Project"),
    ("labelName", "Label"),
    ("scheduledDate", "Scheduled date"),
    ("deadline", "Deadline"),
    ("estimatedMinutes", "Minutes"),
    ("title", "Title"),
    ("hasDeadline", "Has deadline"),
];
const OPS: [(&str, &str); 9] = [
    ("eq", "is"),
    ("neq", "is not"),
    ("lte", "≤"),
    ("gte", "≥"),
    ("lt", "<"),
    ("gt", ">"),
    ("contains", "contains"),
    ("is_empty", "is empty"),
    ("is_not_empty", "is set"),
];

pub struct Rule {
    field: usize,
    op: usize,
    input: Entity<InputState>,
    project: Option<String>,
    picker: Option<usize>,
}
impl Rule {
    pub(super) fn new(a: &Orbit, w: &mut Window, cx: &mut Context<Orbit>, first: bool) -> Self {
        Self {
            field: if first { 0 } else { 1 },
            op: if first { 2 } else { 0 },
            input: a.input_state("Value…", if first { "2" } else { "waiting" }.into(), w, cx),
            project: None,
            picker: None,
        }
    }
    fn condition(&self, cx: &App) -> Value {
        let text = self.input.read(cx).value();
        let val = match FIELDS[self.field].0 {
            "priority" | "estimatedMinutes" => json!(text.parse::<i64>().unwrap_or_default()),
            "projectId" => json!(self.project),
            "hasDeadline" => json!(matches!(text.to_lowercase().as_str(), "true" | "1" | "yes")),
            _ => json!(text.trim()),
        };
        json!({"kind":"condition","field":FIELDS[self.field].0,"op":OPS[self.op].0,"value":val})
    }
}
impl Orbit {
    pub(super) fn ast(&self, cx: &App) -> Value {
        json!({"kind":"group","version":1,"logic":if self.dialog.any{"OR"}else{"AND"},"children":self.dialog.rules.iter().map(|r|r.condition(cx)).collect::<Vec<_>>()})
    }
    pub(super) fn smart(&self, p: Palette, cx: &Context<Self>) -> Div {
        let ast = self.ast(cx);
        let count = items(&self.data, "tasks")
            .iter()
            .filter(|t| views::matches_filter(t, &ast))
            .count();
        let mut panel = col()
            .p_5()
            .gap_3()
            .child(
                row()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(16.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Create Smart View"),
                    )
                    .child(meta(format!("{count} matching tasks"), p)),
            )
            .child(
                row()
                    .gap_2()
                    .child(div().flex_1().child(self.field()))
                    .child(
                        button("match", p)
                            .bg(p.hover)
                            .child(if self.dialog.any {
                                "Match ANY (OR)"
                            } else {
                                "Match ALL (AND)"
                            })
                            .on_click(cx.listener(|a, _, _, cx| {
                                a.dialog.any = !a.dialog.any;
                                cx.notify()
                            })),
                    ),
            );
        for (index, rule) in self.dialog.rules.iter().enumerate() {
            let pick = |n: usize, label: String| {
                button(("select", index * 3 + n), p)
                    .justify_between()
                    .bg(p.hover)
                    .w(px(if n == 1 { 115. } else { 162. }))
                    .child(div().truncate().child(label))
                    .child(icon("ChevronDown", 12., p.secondary))
                    .on_click(cx.listener(move |a, _, _, cx| {
                        let r = &mut a.dialog.rules[index];
                        r.picker = if r.picker == Some(n) { None } else { Some(n) };
                        cx.notify()
                    }))
            };
            let mut line = row()
                .gap_2()
                .child(pick(0, FIELDS[rule.field].1.into()))
                .child(pick(1, OPS[rule.op].1.into()));
            let project = items(&self.data, "projects")
                .iter()
                .find(|t| t["id"] == json!(rule.project));
            if rule.op >= 7 {
                line = line.child(div().flex_1())
            } else if rule.field == 2 {
                line = line.child(
                    div().flex_1().child(pick(
                        2,
                        project
                            .map(|t| s(t, "name"))
                            .unwrap_or_else(|| "Select project".into()),
                    )),
                )
            } else {
                line = line.child(div().flex_1().child(Input::new(&rule.input)))
            }
            panel = panel.child(
                line.child(
                    button(("remove", index), p)
                        .child(icon("Trash2", 14., p.red))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            if a.dialog.rules.len() > 1 {
                                a.dialog.rules.remove(index);
                                cx.notify()
                            }
                        })),
                ),
            );
            if let Some(which) = rule.picker {
                let labels: Vec<String> = match which {
                    0 => FIELDS.iter().map(|t| t.1.into()).collect(),
                    1 => OPS.iter().map(|t| t.1.into()).collect(),
                    _ => items(&self.data, "projects")
                        .iter()
                        .map(|t| s(t, "name"))
                        .collect(),
                };
                panel = panel.child(row().flex_wrap().gap_1().children(
                    labels.into_iter().enumerate().map(|(i, label)| {
                        button(SharedString::from(format!("option-{index}-{i}")), p)
                            .bg(p.active)
                            .child(label)
                            .on_click(cx.listener(move |a, _, w, cx| {
                                let r = &mut a.dialog.rules[index];
                                r.picker = None;
                                match which {
                                    0 => {
                                        r.field = i;
                                        r.op = 0;
                                        r.input.update(cx, |state, cx| {
                                            state.set_value(
                                                match i {
                                                    0 => "2",
                                                    1 => "open",
                                                    4 | 5 => "$today",
                                                    6 => "30",
                                                    8 => "true",
                                                    _ => "",
                                                },
                                                w,
                                                cx,
                                            )
                                        })
                                    }
                                    1 => r.op = i,
                                    _ => {
                                        r.project =
                                            items(&a.data, "projects").get(i).map(|t| s(t, "id"))
                                    }
                                }
                                cx.notify()
                            }))
                    }),
                ))
            }
        }
        panel
            .child(
                button("add-rule", p)
                    .bg(p.hover)
                    .child("+ Add Rule")
                    .on_click(cx.listener(|a, _, w, cx| {
                        let rule = Rule::new(a, w, cx, false);
                        a.dialog.rules.push(rule);
                        cx.notify()
                    })),
            )
            .child(
                row().justify_between().child(self.colors(p, cx)).child(
                    primary("save-view", p)
                        .child("Create view")
                        .on_click(cx.listener(|a, _, w, cx| a.submit(false, w, cx))),
                ),
            )
    }
}
