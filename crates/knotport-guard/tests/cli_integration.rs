#![forbid(unsafe_code)]

use std::process::Command;

use serde_json::{json, Value};
use tempfile::tempdir;

use knotport_guard::audit::append_entry;
use knotport_guard::capability::RootKeyPair;
use knotport_guard::device_sig::{sign_remote_command, SignedRemoteCommand};

fn bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_knotport-guard"))
}

#[test]
fn cli_token_issue_attenuate_verify_roundtrip() {
    let authority = json!({
        "token_id": "tok_cli_1",
        "principal_kind": "bot",
        "bot_id": "bot_builder",
        "session_id": "sess_cli",
        "acts_for": "owner",
        "profile": "workspace-yolo",
        "tainted": false,
        "writable_roots": ["/workspace/app"],
        "readable_roots": ["/workspace"],
        "connectors": {},
        "allowed_egress_domains": ["github.com", "*.npmjs.org"],
        "allowed_mcp_servers": ["git", "fs"],
        "max_depth": 4,
        "issued_at": 1700000000,
        "expires_at": 1700003600
    });

    let issued = bin()
        .args(["issue-token", "--authority-json", &authority.to_string()])
        .output()
        .expect("issue-token");
    assert!(
        issued.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&issued.stderr)
    );
    let issued_val: Value = serde_json::from_slice(&issued.stdout).expect("parse issued");
    let token = issued_val["token"].as_str().unwrap();
    let pub_key = issued_val["root_public_key_hex"].as_str().unwrap();

    let attenuation = json!({
        "max_profile": "read-only",
        "force_tainted": true,
        "allowed_mcp_servers": ["git"]
    });
    let att_out = bin()
        .args([
            "attenuate-token",
            "--token",
            token,
            "--attenuation-json",
            &attenuation.to_string(),
        ])
        .output()
        .expect("attenuate-token");
    assert!(att_out.status.success());
    let att_val: Value = serde_json::from_slice(&att_out.stdout).expect("parse att");
    let att_token = att_val["token"].as_str().unwrap();

    let verify_out = bin()
        .args([
            "verify-token",
            "--token",
            att_token,
            "--root-public-key-hex",
            pub_key,
            "--now",
            "1700000100",
        ])
        .output()
        .expect("verify-token");
    assert!(verify_out.status.success());
    let env: Value = serde_json::from_slice(&verify_out.stdout).expect("parse env");
    assert_eq!(env["profile"], "read-only");
    assert_eq!(env["tainted"], true);
    assert_eq!(env["allowed_mcp_servers"], json!(["git"]));
}

#[test]
fn cli_check_exec_returns_structured_decisions_and_exit_codes() {
    let allow = bin()
        .args(["check-exec", "--command", "git status"])
        .output()
        .expect("check-exec allow");
    assert!(allow.status.success());
    let allow_val: Value = serde_json::from_slice(&allow.stdout).unwrap();
    assert_eq!(allow_val["decision"], "allow_silently");

    let approval = bin()
        .args(["check-exec", "--command", "git push -f origin main"])
        .output()
        .expect("check-exec approval");
    assert_eq!(approval.status.code(), Some(2));
    let app_val: Value = serde_json::from_slice(&approval.stdout).unwrap();
    assert_eq!(app_val["decision"], "require_owner_approval");

    let deny = bin()
        .args(["check-exec", "--command", "cat ~/.ssh/id_ed25519"])
        .output()
        .expect("check-exec deny");
    assert_eq!(deny.status.code(), Some(3));
    let deny_val: Value = serde_json::from_slice(&deny.stdout).unwrap();
    assert_eq!(deny_val["decision"], "deny");
}

#[test]
fn cli_print_sandbox_profile_and_verify_mcp_device_audit() {
    let policy = json!({
        "profile": "workspace-yolo",
        "writable_roots": ["/workspace/demo"],
        "readable_roots": ["/workspace/demo"],
        "home_dir": "/Users/demo"
    });
    let sb = bin()
        .args([
            "print-sandbox-profile",
            "--policy-json",
            &policy.to_string(),
            "--platform",
            "macos",
        ])
        .output()
        .expect("print-sandbox-profile macos");
    assert!(sb.status.success());
    let sb_text = String::from_utf8_lossy(&sb.stdout);
    assert!(sb_text.contains("(version 1)"));
    assert!(sb_text.contains("/Users/demo/.ssh"));

    let linux = bin()
        .args([
            "print-sandbox-profile",
            "--policy-json",
            &policy.to_string(),
            "--platform",
            "linux",
        ])
        .output()
        .expect("print-sandbox-profile linux");
    assert!(linux.status.success());
    let linux_val: Value = serde_json::from_slice(&linux.stdout).unwrap();
    assert!(linux_val["bwrap_args"].is_array());
    assert_eq!(linux_val["landlock"]["abi_version"], 4);

    // MCP pin compute + verify
    let manifest = json!({
        "server_id": "git-mcp",
        "tools": [
            {"name": "status", "description": "git status", "input_schema": {"type": "object"}}
        ]
    });
    let hash_out = bin()
        .args(["verify-mcp-pin", "--manifest-json", &manifest.to_string()])
        .output()
        .expect("hash mcp");
    assert!(hash_out.status.success());
    let hash_val: Value = serde_json::from_slice(&hash_out.stdout).unwrap();
    let expected_hash = hash_val["hash"].as_str().unwrap();

    let match_out = bin()
        .args([
            "verify-mcp-pin",
            "--expected-hash",
            expected_hash,
            "--manifest-json",
            &manifest.to_string(),
        ])
        .output()
        .expect("verify mcp");
    assert!(match_out.status.success());
    let match_val: Value = serde_json::from_slice(&match_out.stdout).unwrap();
    assert_eq!(match_val["status"], "matched");

    // Device sig verify
    let key = RootKeyPair::generate();
    let signed = sign_remote_command(
        SignedRemoteCommand {
            command_id: "cmd_cli_1".into(),
            account_id: "acct_1".into(),
            signer_device_id: "dev_1".into(),
            timestamp: 1_700_000_000,
            nonce: "nonce_cli_1".into(),
            payload: r#"{"op":"ping"}"#.into(),
            signature: String::new(),
        },
        &key.secret_hex(),
    )
    .expect("sign");
    let pinned = json!({ "dev_1": key.public_key_hex() });
    let sig_out = bin()
        .args([
            "verify-device-sig",
            "--command-json",
            &serde_json::to_string(&signed).unwrap(),
            "--pinned-keys-json",
            &pinned.to_string(),
            "--now",
            "1700000010",
        ])
        .output()
        .expect("verify-device-sig");
    assert!(sig_out.status.success());
    let sig_val: Value = serde_json::from_slice(&sig_out.stdout).unwrap();
    assert_eq!(sig_val["valid"], true);

    // Audit log verify
    let dir = tempdir().unwrap();
    let log_path = dir.path().join("events.jsonl");
    append_entry(
        &log_path,
        1_700_000_000,
        "exec_check",
        "bot_1",
        "allow_silently",
        json!({"cmd": "cargo test"}),
    )
    .unwrap();
    let audit_out = bin()
        .args(["verify-audit-log", log_path.to_str().unwrap()])
        .output()
        .expect("verify-audit-log");
    assert!(audit_out.status.success());
    let audit_val: Value = serde_json::from_slice(&audit_out.stdout).unwrap();
    assert_eq!(audit_val["valid"], true);
    assert_eq!(audit_val["entry_count"], 1);
}

#[cfg(target_os = "macos")]
#[test]
fn cli_exec_runs_sandboxed_command_and_gates_with_check_ast() {
    let dir = tempdir().unwrap();
    let workspace = dir.path().join("ws");
    let fake_home = dir.path().join("home");
    std::fs::create_dir_all(&workspace).unwrap();
    std::fs::create_dir_all(fake_home.join(".ssh")).unwrap();
    std::fs::write(fake_home.join(".ssh").join("id_ed25519"), "SECRET_KEY").unwrap();

    let policy = json!({
        "profile": "workspace-yolo",
        "writable_roots": [workspace],
        "readable_roots": [workspace],
        "home_dir": fake_home
    });

    let ok = bin()
        .args([
            "exec",
            "--policy-json",
            &policy.to_string(),
            "--check-ast",
            "--",
            "/bin/echo",
            "sandbox_ok",
        ])
        .output()
        .expect("exec ok");
    assert!(
        ok.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&ok.stderr)
    );
    assert_eq!(String::from_utf8_lossy(&ok.stdout).trim(), "sandbox_ok");

    let denied = bin()
        .args([
            "exec",
            "--policy-json",
            &policy.to_string(),
            "--check-ast",
            "--",
            "cat",
            "~/.ssh/id_ed25519",
        ])
        .output()
        .expect("exec denied");
    assert_eq!(denied.status.code(), Some(3));
}
