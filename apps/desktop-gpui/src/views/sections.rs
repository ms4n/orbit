//! Native counterparts to shared/filter-ast, dates, linear and TaskListView.buildSections.
//! Keep borrowed rows in server order. A task appears in at most one group.
use crate::{Value, items, json};
use chrono::{Datelike, Days, Local, NaiveDate};
use std::collections::HashSet;

pub(super) fn local_date() -> NaiveDate {
    Local::now().date_naive()
}

pub(super) fn field<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

pub(crate) fn friendly(date: NaiveDate, now: NaiveDate) -> String {
    match (date - now).num_days() {
        -1 => "Yesterday".into(),
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        2..=6 => date.format("%a").to_string(),
        _ if date.year() == now.year() => date.format("%b %-d").to_string(),
        _ => date.format("%b %-d, %Y").to_string(),
    }
}

fn string(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => value.to_string(),
    }
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(x) => *x,
        Value::String(x) => !x.is_empty(),
        Value::Number(x) => x.as_f64() != Some(0.0),
        _ => true,
    }
}
fn compare<T: PartialOrd>(a: T, b: T, op: &str) -> bool {
    match op {
        "eq" => a == b,
        "neq" => a != b,
        "gt" => a > b,
        "gte" => a >= b,
        "lt" => a < b,
        "lte" => a <= b,
        _ => false,
    }
}
pub fn matches_filter(task: &Value, filter: &Value) -> bool {
    evaluate(task, filter, local_date())
}
fn evaluate(task: &Value, filter: &Value, now: NaiveDate) -> bool {
    if filter["kind"] == "group" || filter["children"].is_array() {
        let children = items(filter, "children");
        let pred = |f: &Value| evaluate(task, f, now);
        return children.is_empty()
            || if filter["logic"] == "OR" {
                children.iter().any(pred)
            } else {
                children.iter().all(pred)
            };
    }
    let key = field(filter, "field");
    let op = field(filter, "op");
    let target = &filter["value"];
    let right = match target.as_str() {
        Some("$today") => now.to_string(),
        Some("$tomorrow") => (now + Days::new(1)).to_string(),
        Some("$next7d") => (now + Days::new(7)).to_string(),
        _ => string(target),
    };
    if key == "labelName" {
        let labels = items(task, "labels");
        let needle = right.to_lowercase();
        let mut names = labels.iter().map(|l| field(l, "name").to_lowercase());
        return match op {
            "is_empty" => labels.is_empty(),
            "is_not_empty" => !labels.is_empty(),
            "contains" => names.any(|n| n.contains(&needle)),
            "eq" => names.any(|n| n == needle),
            "neq" => names.all(|n| n != needle),
            _ => false,
        };
    }
    if key == "hasDeadline" {
        return (truthy(&task["deadline"]) == truthy(target)) != (op == "neq");
    }
    let raw = &task[key];
    let empty = raw.is_null() || raw == "";
    match op {
        "is_empty" => empty,
        "is_not_empty" => !empty,
        _ if raw.is_null() => op == "neq",
        "contains" => string(raw).to_lowercase().contains(&right.to_lowercase()),
        _ if raw.is_number() => {
            let num = if right.trim().is_empty() {
                0.
            } else {
                right.trim().parse::<f64>().unwrap_or(f64::NAN)
            };
            compare(raw.as_f64().unwrap_or_default(), num, op)
        }
        _ => compare(string(raw), right, op),
    }
}

#[derive(Default)]
pub(super) struct Section<'a> {
    pub id: &'a str,
    pub label: &'a str,
    pub color: Option<&'a str>,
    pub project_group: bool,
    pub tasks: Vec<&'a Value>,
}
fn section<'a>(id: &'a str, label: &'a str, tasks: Vec<&'a Value>) -> Section<'a> {
    Section {
        id,
        label,
        tasks,
        ..Default::default()
    }
}
pub(super) fn top(t: &Value) -> bool {
    t["parentTaskId"].is_null()
        && t["completedAt"].is_null()
        && t["deletedAt"].is_null()
        && !matches!(field(t, "status"), "completed" | "cancelled")
}
pub fn route_count(data: &Value, route: &str) -> usize {
    sections(data, route, local_date())
        .iter()
        .map(|g| g.tasks.len())
        .sum()
}
pub(super) fn sections<'a>(data: &'a Value, route: &str, now: NaiveDate) -> Vec<Section<'a>> {
    let rows: Vec<_> = items(data, "tasks").iter().filter(|t| top(t)).collect();
    let (kind, id) = route.split_once(':').unwrap_or((route, ""));
    let mut result = Vec::new();
    let subset = |k: &str, v: &str| {
        rows.iter()
            .copied()
            .filter(|t| field(t, k) == v)
            .collect::<Vec<_>>()
    };
    match kind {
        "inbox" => result.push(section(
            "inbox",
            "",
            rows.into_iter()
                .filter(|t| t["projectId"].is_null() && t["scheduledDate"].is_null())
                .collect(),
        )),
        "waiting" => result.push(section("waiting", "", subset("status", "waiting"))),
        "saved-view" => {
            if let Some(view) = items(data, "savedViews").iter().find(|v| v["id"] == id) {
                result.push(section(
                    field(view, "id"),
                    "",
                    rows.into_iter()
                        .filter(|t| evaluate(t, &view["filterAst"], now))
                        .collect(),
                ))
            }
        }
        "all" => {
            let mut known = HashSet::new();
            for p in items(data, "projects") {
                let project = field(p, "id");
                known.insert(project);
                let tasks = subset("projectId", project);
                if !tasks.is_empty() {
                    result.push(Section {
                        color: p["color"].as_str(),
                        ..section(project, field(p, "name"), tasks)
                    })
                }
            }
            let rest: Vec<_> = rows
                .into_iter()
                .filter(|t| !known.contains(field(t, "projectId")))
                .collect();
            if !rest.is_empty() {
                result.push(section("none", "No Project", rest))
            }
        }
        "project" => {
            let project = subset("projectId", id);
            let mut known = HashSet::new();
            for sec in items(data, "sections")
                .iter()
                .filter(|v| v["projectId"] == id)
            {
                let sec_id = field(sec, "id");
                known.insert(sec_id);
                let tasks = project
                    .iter()
                    .copied()
                    .filter(|t| t["sectionId"] == sec_id)
                    .collect();
                result.push(Section {
                    project_group: true,
                    ..section(sec_id, field(sec, "name"), tasks)
                })
            }
            if known.is_empty() {
                result.push(section("project", "", project))
            } else {
                let general = project
                    .into_iter()
                    .filter(|t| !known.contains(field(t, "sectionId")))
                    .collect();
                result.insert(
                    0,
                    Section {
                        project_group: true,
                        ..section("unsectioned", "General", general)
                    },
                )
            }
        }
        "today" => {
            let today = now.to_string();
            let soon = (now + Days::new(2)).to_string();
            let mut overdue = Vec::new();
            let mut due = Vec::new();
            let mut deadlines = Vec::new();
            for t in rows {
                let sched = t["scheduledDate"].as_str();
                let deadline = t["deadline"].as_str();
                if [sched, deadline]
                    .into_iter()
                    .flatten()
                    .any(|d| d < today.as_str())
                {
                    overdue.push(t)
                } else if sched == Some(today.as_str()) {
                    due.push(t)
                } else if deadline.is_some_and(|d| d <= soon.as_str()) {
                    deadlines.push(t)
                }
            }
            let label = if overdue.is_empty() { "" } else { "Today" };
            if !overdue.is_empty() {
                result.push(section("overdue", "Overdue", overdue))
            }
            result.push(section("today", label, due));
            if !deadlines.is_empty() {
                result.push(section("deadlines", "Upcoming Deadlines (48h)", deadlines))
            }
        }
        "upcoming" => {
            let sunday = 6 - i64::from(now.weekday().num_days_from_monday());
            let mut groups = [
                section("tomorrow", "Tomorrow", vec![]),
                section("this_week", "This Week", vec![]),
                section("next_week", "Next Week", vec![]),
                section("later", "Later", vec![]),
            ];
            for t in rows {
                let Ok(date) = field(t, "scheduledDate").parse::<NaiveDate>() else {
                    continue;
                };
                let idx = match (date - now).num_days() {
                    ..=0 => continue,
                    1 => 0,
                    d if d <= sunday => 1,
                    d if d <= sunday + 7 => 2,
                    _ => 3,
                };
                groups[idx].tasks.push(t)
            }
            result.extend(groups.into_iter().filter(|s| !s.tasks.is_empty()));
        }
        _ => {}
    }
    result
}

// Same ASCII sort keys as the Worker and packages/shared/src/linear.ts.
pub(crate) fn midpoint(previous: &str, next: &str) -> String {
    let mut key = String::new();
    for i in 0..=previous.len().max(next.len()) {
        let left = *previous.as_bytes().get(i).unwrap_or(&b'0');
        let right = *next.as_bytes().get(i).unwrap_or(&b'z');
        if right.saturating_sub(left) > 1 {
            key.push((left + (right - left) / 2) as char);
            break;
        }
        key.push(left as char)
    }
    key
}

pub(super) enum Target<'a> {
    Head(&'a str),
    End(&'a str),
    Row(&'a str),
}
pub(super) fn move_patch(groups: &[Section], dragged: &str, drop: Target) -> Option<Value> {
    let origin = groups
        .iter()
        .find(|g| g.tasks.iter().any(|t| t["id"] == dragged))?;
    let group = groups.iter().find(|g| match drop {
        Target::Head(id) | Target::End(id) => id == g.id,
        Target::Row(id) => id != dragged && g.tasks.iter().any(|t| t["id"] == id),
    })?;
    let mut rows = if group.project_group {
        group.tasks.clone()
    } else {
        groups
            .iter()
            .flat_map(|s| s.tasks.iter().copied())
            .collect()
    };
    let same = origin.id == group.id || !group.project_group;
    let mut index = match drop {
        Target::Head(_) => 0,
        Target::End(_) => rows.len(),
        Target::Row(id) => rows.iter().position(|t| t["id"] == id)?,
    };
    rows.retain(|t| t["id"] != dragged);
    if !same && let Target::Row(id) = drop {
        index = rows.iter().position(|t| t["id"] == id)?;
    }
    index = index.min(rows.len());
    let key = |i| rows.get(i).map_or("", |t: &&Value| field(t, "sortOrder"));
    let mut patch = json!({"sortOrder":midpoint(key(index.wrapping_sub(1)),key(index))});
    if !same {
        patch["sectionId"] = if group.id == "unsectioned" {
            Value::Null
        } else {
            json!(group.id)
        };
    }
    Some(patch)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn saturday() -> NaiveDate {
        "2026-12-12".parse().unwrap()
    }
    #[::core::prelude::v1::test]
    fn deadlines_and_overdue_take_precedence_and_child_rows_never_count() {
        let data = json!({"tasks":[
            {"id":"due","scheduledDate":"2026-12-12","deadline":"2026-12-13"},
            {"id":"late","scheduledDate":"2026-12-12","deadline":"2026-12-10"},
            {"id":"soon","deadline":"2026-12-14"},{"id":"too-far","deadline":"2026-12-15"},
            {"id":"sub","scheduledDate":"2026-12-12","parentTaskId":"due"}
        ]});
        let groups = sections(&data, "today", saturday());
        assert_eq!(
            groups
                .iter()
                .map(|g| (g.id, g.tasks.len(), crate::s(g.tasks[0], "id")))
                .collect::<Vec<_>>(),
            vec![
                ("overdue", 1, "late".into()),
                ("today", 1, "due".into()),
                ("deadlines", 1, "soon".into())
            ]
        );
    }
    #[::core::prelude::v1::test]
    fn week_ends_on_sunday() {
        let data = json!({"tasks":[{"scheduledDate":"2026-12-13"},{"scheduledDate":"2026-12-14"},{"scheduledDate":"2026-12-20"},{"scheduledDate":"2026-12-21"}]});
        let groups = sections(&data, "upcoming", saturday());
        assert_eq!(
            groups
                .iter()
                .map(|g| (g.id, g.tasks.len()))
                .collect::<Vec<_>>(),
            vec![("tomorrow", 1), ("next_week", 2), ("later", 1)]
        );
    }
    #[::core::prelude::v1::test]
    fn saved_view_nested_filters() {
        let task = json!({"labels":[{"name":"Design"}],"priority":2,"deadline":"2026-12-13"});
        let filter = json!({"kind":"group","logic":"AND","children":[
            {"field":"labelName","op":"contains","value":"SIG"},
            {"field":"deadline","op":"lte","value":"$tomorrow"},
            {"kind":"group","logic":"OR","children":[{"field":"priority","op":"lte","value":"2"},{"field":"title","op":"contains","value":"missing"}]}
        ]});
        assert!(evaluate(&task, &filter, saturday()));
        assert!(!evaluate(&task, &filter, saturday() - Days::new(1)));
    }
    #[::core::prelude::v1::test]
    fn drag_between_named_and_default_sections() {
        let data = json!({"sections":[{"id":"s","name":"First","projectId":"p"}],"tasks":[
            {"id":"loose","projectId":"p","sectionId":"gone","sortOrder":"B"},
            {"id":"one","projectId":"p","sectionId":"s","sortOrder":"A"},
            {"id":"two","projectId":"p","sectionId":"s","sortOrder":"D"}]});
        let groups = sections(&data, "project:p", saturday());
        let patch = move_patch(&groups, "loose", Target::Row("two")).unwrap();
        assert_eq!(patch["sectionId"], "s");
        let order = field(&patch, "sortOrder");
        assert!("A" < order && order < "D");
        assert_eq!(
            move_patch(&groups, "one", Target::Head("unsectioned")).unwrap()["sectionId"],
            Value::Null
        );
        assert!(
            move_patch(&groups, "one", Target::End("s"))
                .unwrap()
                .get("sectionId")
                .is_none()
        );
        assert!(move_patch(&groups, "one", Target::Row("one")).is_none());
    }
}
