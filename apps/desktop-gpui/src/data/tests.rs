use super::*;
use serde_json::json;
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
};

const USER: &str = "owner@orbit.test";
const SESSION: &str = "Set-Cookie: orbit_session=test; HttpOnly; Path=/\r\n";

fn bootstrap(title: &str) -> Value {
    json!({
        "user":{"email":USER}, "accounts":[{"email":USER}], "labels":[],
        "tasks":[{"id":"t", "title":title, "version":1,"status":"open"}]
    })
}

// A real TCP server checks what reqwest put on the wire, including replay IDs.
pub(crate) fn server(
    steps: Vec<(u16, &'static str, Value)>,
) -> (String, thread::JoinHandle<Vec<String>>) {
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", socket.local_addr().unwrap());
    (
        origin,
        thread::spawn(move || {
            let mut received = vec![];
            for (status, headers, body) in steps {
                let (mut stream, _) = socket.accept().unwrap();
                let mut request = BufReader::new(&stream);
                let mut head = String::new();
                while !head.ends_with("\r\n\r\n") {
                    assert_ne!(request.read_line(&mut head).unwrap(), 0);
                }
                let len = head
                    .lines()
                    .find_map(|s| s.strip_prefix("content-length: "))
                    .unwrap_or("0");
                let mut bytes = vec![0; len.parse().unwrap()];
                request.read_exact(&mut bytes).unwrap();
                received.push(head + &String::from_utf8_lossy(&bytes));
                let payload = body.to_string();
                write!(stream,"HTTP/1.1 {status} Test\r\n{headers}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",payload.len()).unwrap();
            }
            received
        }),
    )
}

fn root() -> PathBuf {
    std::env::temp_dir().join(format!("orbit-test-{}", Uuid::new_v4()))
}

#[test]
fn offline_edit_survives_restart_and_replays_once() -> Result<()> {
    let path = root();
    let (url, server) = server(vec![
        (200, SESSION, bootstrap("Original")),
        (503, "", Value::Null),
        (503, "", Value::Null),
        (200, "", bootstrap("Original")),
        (200, "", json!({"task":bootstrap("Edited")["tasks"][0]})),
        (200, "", bootstrap("Edited")),
    ]);
    let api = Api::connect(&url, path.clone())?;
    api.bootstrap()?;
    let response = api.request(
        "PATCH",
        "/api/v1/tasks/t",
        json!({"version":1,"title":"Edited"}),
    )?;
    assert_eq!(response["queued"], true);
    drop(api);
    let api = Api::connect(&url, path.clone())?;
    let offline = api.bootstrap()?;
    assert_eq!(offline["_offline"], true);
    assert_eq!(offline["_queued"], 1);
    assert_eq!(offline["tasks"][0]["title"], "Edited");
    let synced = api.bootstrap()?;
    assert_eq!(synced["_offline"], false);
    assert_eq!(synced["_queued"], 0);
    let requests = server.join().unwrap();
    let key = |i: usize| {
        requests[i]
            .lines()
            .find(|s| s.starts_with("x-idempotency-key: "))
            .unwrap()
    };
    assert_eq!(key(1), key(4));
    assert!(requests[4].contains("x-orbit-account: owner@orbit.test"));
    assert!(requests[4].contains("cookie: orbit_session=test"));
    fs::remove_dir_all(path)?;
    Ok(())
}

#[test]
fn conflict_requires_an_explicit_decision() -> Result<()> {
    for overwrite in [true, false] {
        let path = root();
        let mut steps = vec![
            (200, SESSION, bootstrap("Old")),
            (409, "", json!({"error":"Changed elsewhere"})),
            (200, "", bootstrap("Remote")),
            (200, "", bootstrap("Remote")),
        ];
        if overwrite {
            steps.push((200, "", json!({"task":bootstrap("Local")["tasks"][0]})));
            steps.push((200, "", bootstrap("Local")));
        }
        let (origin, server) = server(steps);
        let api = Api::connect(&origin, path.clone())?;
        api.bootstrap()?;
        let res = api.request(
            "PATCH",
            "/api/v1/tasks/t",
            json!({"title":"Local","version":1}),
        )?;
        assert_eq!(res["conflict"], true);
        let blocked = api.bootstrap()?;
        assert_eq!(blocked["_conflict"]["canOverwrite"], true);
        assert_eq!(blocked["tasks"][0]["title"], "Local");
        assert_eq!(blocked["_conflict"]["remote"]["title"], "Remote");
        let resolved = api.resolve(overwrite)?;
        assert_eq!(
            resolved["tasks"][0]["title"],
            if overwrite { "Local" } else { "Remote" }
        );
        assert!(resolved["_conflict"].is_null());
        assert_eq!(
            server
                .join()
                .unwrap()
                .iter()
                .any(|r| r.contains("\"force\":true")),
            overwrite
        );
        fs::remove_dir_all(path)?;
    }
    Ok(())
}

#[test]
fn stale_account_requests_cannot_write_or_read_drafts() -> Result<()> {
    let path = root();
    let (origin, server) = server(vec![
        (200, SESSION, bootstrap("First")),
        (200, SESSION, json!({"user":{"email":"second@orbit.test"}})),
        (401, "", json!({"error":"Expired"})),
    ]);
    let api = Api::connect(&origin, path.clone())?;
    api.bootstrap()?;
    let old = api.for_account(USER);
    old.save_draft("task1", &json!("first draft"))?;
    assert_eq!(old.draft("task1")?, "first draft");
    api.request("POST", "/auth/switch", json!({"email":"second@orbit.test"}))?;
    assert!(old.draft("task1").is_err());
    assert!(api.draft("task1")?.is_null());
    assert!(
        old.request("POST", "/api/v1/tasks", json!({"title":"Wrong account"}))
            .is_err()
    );
    assert!(api.bootstrap()?.is_null());
    assert!(api.cookie().is_empty());
    assert!(api.bootstrap().is_err());
    assert!(
        api.download("https://unrelated.test/api/v1/attachments/test")
            .is_err()
    );
    server.join().unwrap();
    fs::remove_dir_all(path)?;
    Ok(())
}

#[test]
fn offline_create_rewrites_both_queued_and_late_task_references() -> Result<()> {
    let path = root();
    let assigned = json!({"id":"server-id","title":"New","status":"open","version":1});
    let (origin, worker) = server(vec![
        (200, SESSION, bootstrap("First")),
        (503, "", Value::Null), // create
        (503, "", Value::Null), // cached bootstrap
        (503, "", Value::Null), // child queued while offline
        (200, "", bootstrap("First")),
        (201, "", json!({"task":assigned})),
        (
            201,
            "",
            json!({"task":{"id":"child","parentTaskId":"server-id"}}),
        ),
        (200, "", bootstrap("First")),
        (200, "", json!({"task":assigned})),
    ]);
    let api = Api::connect(&origin, path.clone())?;
    api.bootstrap()?;
    api.request("POST", "/api/v1/tasks", json!({"title":"New"}))?;
    let data = api.bootstrap()?;
    let temporary = data["tasks"][1]["id"].as_str().unwrap().to_owned();
    assert!(temporary.starts_with("local-"));
    api.save_draft(&temporary, &json!({"text":"Before reconnect"}))?;
    api.request(
        "POST",
        "/api/v1/tasks",
        json!({"title":"Subtask","parentTaskId":temporary}),
    )?;
    let synced = api.bootstrap()?;
    assert_eq!(synced["_queued"], 0);
    assert_eq!(synced["_assigned"][&temporary], "server-id");
    assert_eq!(api.draft("server-id")?["text"], "Before reconnect");
    api.save_draft(&temporary, &json!({"text":"Late editor save"}))?;
    assert_eq!(api.draft("server-id")?["text"], "Late editor save");
    drop(api);
    let api = Api::connect(&origin, path.clone())?;
    api.request(
        "PATCH",
        &format!("/api/v1/tasks/{temporary}"),
        json!({"description":temporary}),
    )?;
    let sent = worker.join().unwrap();
    assert!(sent[6].contains("\"parentTaskId\":\"server-id\""));
    assert!(sent[8].starts_with("PATCH /api/v1/tasks/server-id "));
    assert!(sent[8].contains(&temporary)); // Text must never be rewritten.
    fs::remove_dir_all(path)?;
    Ok(())
}

#[test]
fn offline_undo_restores_a_row_with_the_expected_version() -> Result<()> {
    for (method, action, undo, version) in [
        ("POST", "/complete?today=2026-12-01", "reopen", 3),
        ("DELETE", "", "restore", 2),
    ] {
        let path = root();
        let (origin, worker) = server(vec![
            (200, SESSION, bootstrap("First")),
            (503, "", Value::Null),
            (503, "", Value::Null),
            (503, "", Value::Null),
            (503, "", Value::Null),
        ]);
        let api = Api::connect(&origin, path.clone())?;
        api.bootstrap()?;
        api.request(method, &format!("/api/v1/tasks/t{action}"), Value::Null)?;
        assert_eq!(api.bootstrap()?["tasks"], json!([]));
        api.request("POST", &format!("/api/v1/tasks/t/{undo}"), Value::Null)?;
        let restored = api.bootstrap()?;
        assert_eq!(restored["tasks"][0]["title"], "First");
        assert_eq!(restored["tasks"][0]["version"], version);
        worker.join().unwrap();
        fs::remove_dir_all(path)?;
    }
    Ok(())
}

#[test]
fn removed_account_cannot_replay_pending_edits_against_another_workspace() -> Result<()> {
    let path = root();
    let (origin, worker) = server(vec![
        (200, SESSION, bootstrap("First")),
        (503, "", Value::Null),
        (
            403,
            "Set-Cookie: orbit_session=replacement; Path=/\r\n",
            json!({"code":"account_removed"}),
        ),
        (
            200,
            "",
            json!({"user":{"email":"second@orbit.test"},"tasks":[]}),
        ),
        (503, "", Value::Null),
    ]);
    let api = Api::connect(&origin, path.clone())?;
    api.bootstrap()?;
    api.request("PATCH", "/api/v1/tasks/t", json!({"title":"Private"}))?;
    let next = api.bootstrap()?;
    assert_eq!(next["user"]["email"], "second@orbit.test");
    assert_eq!(next["_queued"], 0);
    assert_eq!(api.bootstrap()?["tasks"], json!([]));
    let requests = worker.join().unwrap();
    assert!(requests[3].contains("cookie: orbit_session=replacement"));
    assert!(!requests[3].contains("x-orbit-account: "));
    assert!(requests[4].contains("x-orbit-account: second@orbit.test"));
    fs::remove_dir_all(path)?;
    Ok(())
}

fn with_pages(pages: Value) -> Value {
    let mut data = bootstrap("Task");
    data["tasks"][0]["pages"] = pages;
    data
}

#[test]
fn tab_writes_change_the_tab_list_only() {
    let mut data = with_pages(json!([{"id":"a","title":"Plan","sortOrder":0}]));
    let path = "/api/v1/tasks/t/pages";
    project_page(&mut data, "POST", path, &json!({"title":"Proof"}), &Value::Null, Some("local-1".into()));
    project_page(&mut data, "PATCH", "/api/v1/tasks/t/pages/a", &json!({"title":"Plan B","body":"text"}), &Value::Null, None);
    let task = &data["tasks"][0];
    assert_eq!(task["title"], "Task");
    assert_eq!(task["version"], 1);
    assert_eq!(task["pages"][0]["title"], "Plan B");
    assert!(task["pages"][0]["body"].is_null(), "lists carry no tab text");
    assert_eq!(task["pages"][1]["id"], "local-1");
    assert_eq!(task["pages"][1]["sortOrder"], 1);
    // Deleting a tab never deletes the task.
    project_page(&mut data, "DELETE", "/api/v1/tasks/t/pages/a", &Value::Null, &Value::Null, None);
    assert_eq!(data["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(data["tasks"][0]["pages"].as_array().unwrap().len(), 1);
    assert_eq!(page_target("/api/v1/tasks/t/pages/a"), Some(("t", Some("a"))));
    assert_eq!(page_target("/api/v1/tasks/t"), None);
    assert_eq!(page_target("/api/v1/tasks/t/complete?today=2026-12-16"), None);
}

#[test]
fn offline_tab_writes_queue_and_follow_the_new_id() -> Result<()> {
    let path = root();
    let page = json!({"id":"p1","title":"Proof","sortOrder":0,"createdAt":"x","updatedAt":"x","body":""});
    let (url, server) = server(vec![
        (200, SESSION, with_pages(json!([]))),
        (200, "", json!({"task":{"id":"t","title":"Task","version":1,"pages":[]}})),
        (503, "", Value::Null),
        (503, "", Value::Null),
        (503, "", Value::Null),
        (503, "", Value::Null),
        (200, "", with_pages(json!([]))),
        (201, "", json!({"page":page})),
        (200, "", json!({"page":{"id":"p1","title":"Proof","sortOrder":0,"body":"Checked"}})),
        (200, "", with_pages(json!([{"id":"p1","title":"Proof","sortOrder":0}]))),
    ]);
    let api = Api::connect(&url, path.clone())?;
    api.bootstrap()?;
    api.task_detail("t")?;
    let queued = api.request("POST", "/api/v1/tasks/t/pages", json!({"title":"Proof"}))?;
    assert_eq!(queued["queued"], true);
    let offline = api.bootstrap()?;
    assert_eq!(offline["_offline"], true);
    assert_eq!(offline["tasks"][0]["title"], "Task");
    let local = offline["tasks"][0]["pages"][0]["id"].as_str().unwrap().to_owned();
    assert!(local.starts_with("local-"));
    assert_eq!(offline["tasks"][0]["pages"][0]["title"], "Proof");
    // The saved copy, with the new tab on it, while offline.
    let detail = api.task_detail("t")?;
    assert_eq!(detail["pages"][0]["id"], local.as_str());
    assert_eq!(detail["pages"][0]["body"], "");
    let edit = format!("/api/v1/tasks/t/pages/{local}");
    api.request("PATCH", &edit, json!({"body":"Checked"}))?;
    let synced = api.bootstrap()?;
    assert_eq!(synced["_queued"], 0);
    assert_eq!(synced["tasks"][0]["pages"][0]["id"], "p1");
    let requests = server.join().unwrap();
    assert!(requests[7].starts_with("POST /api/v1/tasks/t/pages "));
    assert!(requests[8].starts_with("PATCH /api/v1/tasks/t/pages/p1 "), "{}", requests[8]);
    assert!(requests[8].contains("\"body\":\"Checked\""));
    fs::remove_dir_all(path)?;
    Ok(())
}

#[test]
fn a_new_task_shows_at_once_in_a_stable_place() {
    let mut data = bootstrap("Old");
    data["tasks"][0]["sortOrder"] = json!("0000000001-abcd");
    let key = Uuid::now_v7().to_string();
    let body = json!({"title":"Fresh","projectId":null,"scheduledDate":"2026-12-16"});
    project_write(&mut data, "POST", "/api/v1/tasks", &body, &key);
    let task = &data["tasks"][1];
    assert_eq!(task["id"], format!("local-{key}"));
    assert_eq!(task["title"], "Fresh");
    assert_eq!(task["scheduledDate"], "2026-12-16");
    let order = task["sortOrder"].as_str().unwrap().to_owned();
    assert!(order.as_str() > "0000000001-abcd", "after older tasks, like the server's order");
    assert_eq!(order.len(), 15);
    // The same key gives the same place on every render and after a restart.
    let mut again = bootstrap("Old");
    project_write(&mut again, "POST", "/api/v1/tasks", &body, &key);
    assert_eq!(again["tasks"][1]["sortOrder"], order.as_str());
}

#[test]
fn an_online_create_maps_its_draft_id_to_the_server_id() -> Result<()> {
    let path = root();
    let created = json!({"id":"real","title":"Fresh","version":1,"status":"open"});
    let mut after = bootstrap("Old");
    after["tasks"].as_array_mut().unwrap().push(created.clone());
    let after = after;
    let (url, server) = server(vec![
        (200, SESSION, bootstrap("Old")),
        (201, "", json!({"task":created})),
        (200, "", after),
        (200, "", json!({"task":created})),
    ]);
    let api = Api::connect(&url, path.clone())?;
    api.bootstrap()?;
    let key = Uuid::now_v7().to_string();
    api.request_keyed("POST", "/api/v1/tasks", json!({"title":"Fresh"}), Some(key.clone()))?;
    let synced = api.bootstrap()?;
    let local = format!("local-{key}");
    assert_eq!(synced["_assigned"][local.as_str()], "real");
    assert_eq!(synced["tasks"].as_array().unwrap().len(), 2, "no duplicate draft");
    // An edit made to the draft before the answer goes to the real task.
    api.request("PATCH", &format!("/api/v1/tasks/{local}"), json!({"title":"Fresher"}))?;
    let requests = server.join().unwrap();
    assert!(requests[1].contains(&format!("x-idempotency-key: {key}")));
    assert!(requests[3].starts_with("PATCH /api/v1/tasks/real "), "{}", requests[3]);
    fs::remove_dir_all(path)?;
    Ok(())
}

#[test]
fn a_rejected_create_rolls_back() -> Result<()> {
    let path = root();
    let (url, server) = server(vec![
        (200, SESSION, bootstrap("Old")),
        (400, "", json!({"error":"Title is too long"})),
        (200, "", bootstrap("Old")),
    ]);
    let api = Api::connect(&url, path.clone())?;
    api.bootstrap()?;
    let error = api
        .request_keyed("POST", "/api/v1/tasks", json!({"title":"x"}), Some(Uuid::now_v7().to_string()))
        .unwrap_err();
    assert!(error.to_string().contains("Title is too long"));
    let after = api.bootstrap()?;
    assert_eq!(after["_queued"], 0);
    assert_eq!(after["tasks"].as_array().unwrap().len(), 1);
    assert!(after["_assigned"].is_null());
    server.join().unwrap();
    fs::remove_dir_all(path)?;
    Ok(())
}
