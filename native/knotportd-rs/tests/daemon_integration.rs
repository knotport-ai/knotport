use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use tempfile::TempDir;

#[test]
fn knotportd_rs_stdio_daemon_round_trips_git_journal_and_watch() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("agent-session-domain.db");
    let repo_dir = dir.path().join("repo");
    fs::create_dir_all(&repo_dir).unwrap();

    // Initialize a minimal git repo for git-status probe.
    let run_git = |args: &[&str]| {
        let out = Command::new("git")
            .arg("-C")
            .arg(&repo_dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "Daemon Test")
            .env("GIT_AUTHOR_EMAIL", "test@knotport.local")
            .env("GIT_COMMITTER_NAME", "Daemon Test")
            .env("GIT_COMMITTER_EMAIL", "test@knotport.local")
            .output()
            .expect("git");
        assert!(out.status.success());
    };
    run_git(&["init", "-b", "main"]);
    fs::write(repo_dir.join("hello.txt"), "hello\n").unwrap();
    run_git(&["add", "."]);
    run_git(&["commit", "-m", "init"]);
    fs::write(repo_dir.join("hello.txt"), "hello\nworld\n").unwrap();

    let mut child = Command::new(env!("CARGO_BIN_EXE_knotportd-rs"))
        .args(["serve", "--db", db_path.to_str().unwrap()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn knotportd-rs");

    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    let mut rpc = |req: Value| -> Value {
        writeln!(stdin, "{req}").unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("valid response json")
    };

    let health = rpc(json!({ "op": "health", "id": 1 }));
    assert_eq!(health["ok"], true);
    assert_eq!(health["result"]["service"], "knotportd-rs");

    let status_gix = rpc(json!({
        "op": "git-status",
        "id": 2,
        "path": repo_dir.to_str().unwrap(),
        "interactive": true
    }));
    assert_eq!(status_gix["ok"], true);
    assert_eq!(status_gix["result"]["engine"]["kind"], "gix");
    assert_eq!(status_gix["result"]["entries"][0]["path"], "hello.txt");
    assert_eq!(status_gix["result"]["entries"][0]["added"], 1);

    let w = rpc(json!({
        "op": "journal-write",
        "id": 3,
        "session_id": "s-daemon",
        "epoch": "e1",
        "item_id": "item-1",
        "ordinal": 1,
        "payload_json": "{\"kind\":\"message\",\"text\":\"hi\"}",
        "urgent": true
    }));
    assert_eq!(w["ok"], true);

    let page = rpc(json!({
        "op": "journal-read-page",
        "id": 4,
        "session_id": "s-daemon",
        "epoch": "e1",
        "after_ordinal": null,
        "limit": 10
    }));
    assert_eq!(page["ok"], true);
    assert_eq!(page["result"]["items"][0]["payload"]["text"], "hi");

    let sub = rpc(json!({
        "op": "watch-subscribe",
        "id": 5,
        "sub_id": 10,
        "dir": repo_dir.to_str().unwrap()
    }));
    assert_eq!(sub["ok"], true);

    let unsub = rpc(json!({
        "op": "watch-unsubscribe",
        "id": 6,
        "sub_id": 10
    }));
    assert_eq!(unsub["ok"], true);

    drop(stdin);
    let status = child.wait().unwrap();
    assert!(status.success());
}

#[test]
fn knotportd_rs_serve_without_db_supports_git_batch_ops_and_dynamic_journal_paths() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("dynamic-agent-session-domain.db");
    let repo_dir = dir.path().join("repo");
    fs::create_dir_all(&repo_dir).unwrap();

    let run_git = |args: &[&str]| -> String {
        let out = Command::new("git")
            .arg("-C")
            .arg(&repo_dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "Daemon Test")
            .env("GIT_AUTHOR_EMAIL", "test@knotport.local")
            .env("GIT_COMMITTER_NAME", "Daemon Test")
            .env("GIT_COMMITTER_EMAIL", "test@knotport.local")
            .output()
            .expect("git");
        assert!(out.status.success());
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    };
    run_git(&["init", "-b", "main"]);
    fs::write(repo_dir.join("a.txt"), "one\n").unwrap();
    run_git(&["add", "."]);
    run_git(&["commit", "-m", "first"]);
    let first_oid = run_git(&["rev-parse", "HEAD"]);
    fs::write(repo_dir.join("a.txt"), "one\ntwo\n").unwrap();
    run_git(&["add", "."]);
    run_git(&["commit", "-m", "second"]);
    let second_oid = run_git(&["rev-parse", "HEAD"]);

    let mut child = Command::new(env!("CARGO_BIN_EXE_knotportd-rs"))
        .args(["serve"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn knotportd-rs");

    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    let mut rpc = |req: Value| -> Value {
        writeln!(stdin, "{req}").unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("valid response json")
    };

    let refs = rpc(json!({
        "op": "git-for-each-ref",
        "id": 1,
        "path": repo_dir.to_str().unwrap(),
        "prefix": "refs/heads/"
    }));
    assert_eq!(refs["ok"], true);
    assert_eq!(refs["result"]["refs"][0]["shortName"], "main");

    let ab = rpc(json!({
        "op": "git-rev-list-ahead-behind",
        "id": 2,
        "path": repo_dir.to_str().unwrap(),
        "local_rev": second_oid,
        "upstream_rev": first_oid
    }));
    assert_eq!(ab["ok"], true);
    assert_eq!(ab["result"]["ahead"], 1);
    assert_eq!(ab["result"]["behind"], 0);

    let batch = rpc(json!({
        "op": "git-cat-file-batch",
        "id": 3,
        "path": repo_dir.to_str().unwrap(),
        "oids": [format!("{second_oid}^{{tree}}:a.txt")],
        "max_bytes": 1024
    }));
    assert_eq!(batch["ok"], true);
    assert_eq!(batch["result"]["blobs"][0]["found"], true);
    assert_eq!(batch["result"]["blobs"][0]["objectKind"], "blob");
    assert_eq!(batch["result"]["blobs"][0]["tooLarge"], false);

    let write_batch = rpc(json!({
        "op": "journal-write-batch",
        "id": 4,
        "db_path": db_path.to_str().unwrap(),
        "session_id": "s-batch",
        "workspace_id": "ws-1",
        "epoch": "e1",
        "urgent": true,
        "saved_at": 100,
        "steps": [
            { "item_id": "i1", "ordinal": 1, "payload_json": "{\"n\":1}" },
            { "item_id": "i2", "ordinal": 2, "payload_json": "{\"n\":2}" }
        ]
    }));
    assert_eq!(write_batch["ok"], true);
    assert_eq!(write_batch["result"]["stepsWritten"], 2);

    let page = rpc(json!({
        "op": "journal-read-page",
        "id": 5,
        "db_path": db_path.to_str().unwrap(),
        "session_id": "s-batch",
        "epoch": "e1",
        "after_ordinal": null,
        "limit": 10
    }));
    assert_eq!(page["ok"], true);
    assert_eq!(page["result"]["items"].as_array().unwrap().len(), 2);

    let close = rpc(json!({
        "op": "journal-close",
        "id": 6,
        "db_path": db_path.to_str().unwrap()
    }));
    assert_eq!(close["ok"], true);
    assert_eq!(close["result"]["closed"], true);

    drop(stdin);
    let status = child.wait().unwrap();
    assert!(status.success());
}

#[test]
fn knotportd_rs_enforces_lru_open_journal_cap_and_reaps_burst_requests() {
    let dir = TempDir::new().expect("tempdir");
    let mut child = Command::new(env!("CARGO_BIN_EXE_knotportd-rs"))
        .args(["serve"])
        .env("KNOTPORT_MAX_OPEN_JOURNALS", "2")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn knotportd-rs");

    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    let mut rpc = |req: Value| -> Value {
        writeln!(stdin, "{req}").unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("valid response json")
    };

    // Open and write to 5 distinct temp databases with max_open_journals=2.
    let mut req_id = 1u64;
    let mut paths = Vec::new();
    for i in 0..5usize {
        let p = dir.path().join(format!("lru-db-{i}.db"));
        let w = rpc(json!({
            "op": "journal-write",
            "id": req_id,
            "db_path": p.to_str().unwrap(),
            "session_id": format!("s-{i}"),
            "epoch": "e1",
            "item_id": "item-1",
            "ordinal": 1,
            "payload_json": "{\"ok\":true}",
            "urgent": true
        }));
        req_id += 1;
        assert_eq!(w["ok"], true);
        paths.push(p);

        let health = rpc(json!({ "op": "health", "id": req_id }));
        req_id += 1;
        assert_eq!(health["ok"], true);
        let open_count = health["result"]["openJournals"].as_u64().unwrap();
        assert!(
            open_count <= 2,
            "openJournals exceeded configured cap 2: {open_count}"
        );
    }

    // Evicted first DB must still be durably readable upon reopen.
    let page = rpc(json!({
        "op": "journal-read-page",
        "id": req_id,
        "db_path": paths[0].to_str().unwrap(),
        "session_id": "s-0",
        "epoch": "e1",
        "after_ordinal": null,
        "limit": 10
    }));
    req_id += 1;
    assert_eq!(page["ok"], true);
    assert_eq!(page["result"]["items"].as_array().unwrap().len(), 1);

    // Burst 250 concurrent-capable health requests to verify JoinSet reaping & clean shutdown.
    for _ in 0..250 {
        let h = rpc(json!({ "op": "health", "id": req_id }));
        req_id += 1;
        assert_eq!(h["ok"], true);
    }

    drop(stdin);
    let status = child.wait().unwrap();
    assert!(status.success());
}
