// Match the web parser with local calendar arithmetic, never UTC midnight.
use chrono::{Datelike, Days, NaiveDate, Weekday};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::LazyLock;

pub fn resolve(expr: &str, now: NaiveDate) -> Option<NaiveDate> {
    let expr = expr.trim().to_ascii_lowercase();
    if let Ok(date) = expr.parse::<NaiveDate>() {
        return Some(date);
    }
    match expr.as_str() {
        "today" | "tod" => return Some(now),
        "tom" | "tomorrow" => return now.succ_opt(),
        _ => {}
    }
    if let Some(tail) = expr.strip_prefix("in ") {
        for suffix in ["days", "day", "d"] {
            if let Some(n) = tail.strip_suffix(suffix) {
                return now.checked_add_days(Days::new(n.trim().parse().ok()?));
            }
        }
    }
    let day = expr.strip_prefix("next ").unwrap_or(&expr);
    let day = match day {
        "tues" => "tue",
        "thur" | "thurs" => "thu",
        v => v,
    };
    if let Ok(d) = day.parse::<Weekday>() {
        let current = now.weekday().num_days_from_monday();
        let target = d.num_days_from_monday();
        let diff = if expr.starts_with("next ") {
            7 - current + target
        } else {
            (target + 6 - current) % 7 + 1
        };
        return now.checked_add_days(Days::new(diff.into()));
    }
    let (m, d) = expr.split_once(' ')?;
    let month = if m == "sept" { "sep" } else { m }
        .parse::<chrono::Month>()
        .ok()?
        .number_from_month();
    let day = d.parse().ok()?;
    let year = now.year() + i32::from((month, day) < (now.month(), now.day()));
    NaiveDate::from_ymd_opt(year, month, day)
}

pub struct Parsed {
    pub body: Value,
    pub chips: Vec<(String, String)>,
    pub project: Option<String>,
    pub project_index: Option<usize>,
}
pub fn parse(raw: &str, now: NaiveDate, dismissed: &HashSet<String>) -> Parsed {
    static DURATION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(\d+(?:\.\d+)?)(m|min|mins|h|hr|hrs)$").unwrap());
    let words: Vec<&str> = raw.split_whitespace().collect();
    let mut title = vec![];
    let mut chips = vec![];
    let mut labels: Vec<String> = vec![];
    let mut body = json!({});
    let mut project = None;
    let mut project_index = None;
    let mut i = 0;
    while i < words.len() {
        let w = words[i];
        let low = w.to_ascii_lowercase();
        let mut len = 1;
        let mut key = "";
        let mut val = Value::Null;
        if let Some(t) = low.strip_prefix("due:").and_then(|v| resolve(v, now)) {
            key = "deadline";
            val = json!(t.to_string())
        } else if low == "!waiting" {
            key = "status";
            val = json!("waiting")
        } else if (w.starts_with('#') || w.starts_with('@'))
            && (2..=51).contains(&w.len())
            && w[1..]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            key = if w.starts_with('#') {
                "project"
            } else {
                "label"
            };
            val = json!(&w[1..])
        } else if matches!(low.as_str(), "p1" | "p2" | "p3" | "p4") {
            key = "priority";
            val = json!(low.as_bytes()[1] - b'0')
        } else if let Some(m) = DURATION.captures(&low) {
            let minutes = (m[1].parse::<f64>().unwrap_or(0.)
                * if m[2].starts_with('h') { 60. } else { 1. })
            .round() as i64;
            if (1..=1440).contains(&minutes) {
                key = "estimatedMinutes";
                val = json!(minutes)
            }
        } else {
            for n in (1..=3.min(words.len() - i)).rev() {
                let phrase = words[i..i + n].join(" ");
                if let Some(d) = resolve(&phrase, now) {
                    key = "scheduledDate";
                    val = json!(d.to_string());
                    len = n;
                    break;
                }
            }
        }
        let token = words[i..i + len].join(" ");
        let id = format!("{key}:{i}:{token}");
        if key.is_empty()
            || dismissed.contains(&id)
            || (!body[key].is_null() && key != "label")
            || (key == "project" && project.is_some())
        {
            title.push(token);
        } else {
            let label = match key {
                "deadline" => format!("Due {}", val.as_str().unwrap()),
                "scheduledDate" => {
                    if val == now.to_string() {
                        "Today".into()
                    } else {
                        val.as_str().unwrap().into()
                    }
                }
                "status" => "Waiting".into(),
                "priority" => token.to_uppercase(),
                _ => token.clone(),
            };
            chips.push((id, label));
            match key {
                "project" => {
                    project = Some(w[1..].to_owned());
                    project_index = Some(i);
                }
                "label" => {
                    if !labels.iter().any(|l| l.eq_ignore_ascii_case(&w[1..])) {
                        labels.push(w[1..].into())
                    }
                }
                _ => body[key] = val,
            }
        }
        i += len;
    }
    body["title"] = json!(title.join(" "));
    body["labelNames"] = json!(labels);
    Parsed {
        body,
        chips,
        project,
        project_index,
    }
}

// A picker selection replaces just the parsed project. Other hashtags and
// dismissed metadata must stay literal after the word positions shift.
pub fn remove_project(raw: &str, index: usize, dismissed: &mut HashSet<String>) -> String {
    let mut words: Vec<_> = raw.split_whitespace().collect();
    if index >= words.len() {
        return raw.to_owned();
    }
    words.remove(index);
    *dismissed = dismissed
        .drain()
        .filter_map(|id| {
            let mut parts = id.splitn(3, ':');
            let key = parts.next()?;
            let at = parts.next()?.parse::<usize>().ok()?;
            let token = parts.next()?;
            (at != index).then(|| format!("{key}:{}:{token}", at - usize::from(at > index)))
        })
        .collect();
    for (i, word) in words.iter().enumerate() {
        if word.starts_with('#') {
            dismissed.insert(format!("project:{i}:{word}"));
        }
    }
    words.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parsed(raw: &str) -> Parsed {
        parse(raw, "2026-12-04".parse().unwrap(), &HashSet::new())
    }
    #[test]
    fn metadata() {
        let p = parsed("Follow up #ops @team @Team p1 tom due:2026-12-15 1.5h !waiting");
        assert_eq!(p.project.as_deref(), Some("ops"));
        assert_eq!(
            p.body,
            json!({"title":"Follow up","labelNames":["team"],"priority":1,"scheduledDate":"2026-12-05","deadline":"2026-12-15","estimatedMinutes":90,"status":"waiting"})
        )
    }
    #[test]
    fn dates_and_literals() {
        for (raw, date) in [
            ("in 3d", "2026-12-07"),
            ("next mon", "2026-12-07"),
            ("Dec 12", "2026-12-12"),
            ("jan 2", "2027-01-02"),
            ("fri", "2026-12-11"),
        ] {
            assert_eq!(parsed(raw).body["scheduledDate"], date)
        }
        let t = "Review Mayberg memo about p50 latency ☕ Feb 30";
        assert_eq!(parsed(t).body["title"], t);
    }
    #[test]
    fn changing_project_keeps_literal_hashtags_and_dismissed_dates() {
        let raw = "Discuss #design #123 due:fri";
        let p = parsed(raw);
        let mut dismissed = HashSet::from([p.chips.last().unwrap().0.clone()]);
        let raw = remove_project(raw, p.project_index.unwrap(), &mut dismissed);
        let p = parse(&raw, "2026-12-04".parse().unwrap(), &dismissed);
        assert!(p.project.is_none());
        assert_eq!(p.body["title"], "Discuss #123 due:fri");
    }
    #[test]
    fn dismissed_chip_stays_in_title() {
        let raw = "Call recruiter mon p2";
        let key = parsed(raw).chips[0].0.clone();
        let p = parse(raw, "2026-12-04".parse().unwrap(), &HashSet::from([key]));
        assert_eq!(p.body["title"], "Call recruiter mon");
        assert_eq!(p.body["priority"], 2);
    }
}
