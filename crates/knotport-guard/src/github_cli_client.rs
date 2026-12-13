use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{json, Value};

use knotport_guard::capability::EffectiveEnvelope;
use knotport_guard::execpolicy::{evaluate_command, ExecDecision};

use crate::github_cli_args::{body_file, exec_repo_clone};

const FRAME_LIMIT: u64 = 1024 * 1024;
const STREAM_LIMIT: usize = 512 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);

fn trusted_socket(endpoint: &Path) -> bool {
    let Some(parent) = endpoint.parent().filter(|_| endpoint.is_absolute()) else {
        return false;
    };
    let Ok(real_parent) = fs::canonicalize(parent) else {
        return false;
    };
    let Ok(socket) = fs::symlink_metadata(endpoint) else {
        return false;
    };
    let Ok(dir) = fs::metadata(&real_parent) else {
        return false;
    };
    socket.file_type().is_socket()
        && socket.uid() == dir.uid()
        && socket.mode() & 0o077 == 0
        && dir.mode() & 0o022 == 0
        && real_parent.ancestors().all(|path| {
            fs::metadata(path)
                .map(|entry| entry.mode() & 0o022 == 0 || entry.mode() & 0o1000 != 0)
                .unwrap_or(false)
        })
}

pub fn run(args: &[String]) -> Result<ExitCode, String> {
    let policy = env::var("KNOTPORT_GUARD_POLICY_JSON")
        .map_err(|_| "The GitHub workspace policy is unavailable")?;
    let envelope: EffectiveEnvelope =
        serde_json::from_str(&policy).map_err(|_| "Invalid GitHub workspace policy")?;
    let command = args
        .iter()
        .fold(String::from("gh"), |mut command, argument| {
            command.push_str(" '");
            command.push_str(&argument.replace('\'', "'\\''"));
            command.push('\'');
            command
        });
    match evaluate_command(&command, &envelope).decision {
        ExecDecision::AllowSilently => {}
        // The broker queues its own owner approval before a merge can reach GitHub.
        ExecDecision::RequireOwnerApproval { rule, .. }
            if rule == "gh-pr-merge"
                && matches!(args, [group, command, ..] if group == "pr" && command == "merge") => {}
        _ => return Err("The GitHub command was blocked by the workspace policy".into()),
    }
    let endpoint = env::var_os("KNOTPORT_AGENT_RPC_ENDPOINT")
        .ok_or("The GitHub workspace broker socket is unavailable")?;
    let token = env::var("KNOTPORT_GITHUB_BROKER_CAPABILITY")
        .map_err(|_| "GitHub requires an owner workspace session")?;
    let endpoint = Path::new(&endpoint);
    if !trusted_socket(endpoint) {
        return Err("The GitHub workspace broker socket is not private".into());
    }
    if matches!(args, [group, command, ..] if group == "repo" && command == "clone") {
        return exec_repo_clone(&args[2..]);
    }
    let mut socket = UnixStream::connect(endpoint)
        .map_err(|_| "Could not connect to the GitHub workspace broker")?;
    socket
        .set_write_timeout(Some(TIMEOUT))
        .and_then(|()| socket.set_read_timeout(Some(TIMEOUT)))
        .map_err(|_| "Could not configure the GitHub workspace broker socket")?;
    let api = args.first().is_some_and(|command| command == "api");
    let (command, supplied) = if api {
        ("api".to_owned(), &args[1..])
    } else if args.len() >= 2 {
        (args[..2].join(" "), &args[2..])
    } else {
        return Err("A GitHub command is required".into());
    };
    let mut args = Vec::new();
    let mut json_fields = None;
    let mut supplied = supplied.iter();
    while let Some(argument) = supplied.next() {
        if argument == "--json" {
            json_fields = Some(supplied.next().ok_or("Missing value for --json")?.as_str());
        } else if let Some(fields) = argument.strip_prefix("--json=") {
            json_fields = Some(fields);
        } else if !api && matches!(argument.as_str(), "--body-file" | "-F") {
            let path = supplied.next().ok_or("Missing value for --body-file")?;
            args.push(body_file(path)?);
        } else if let Some(path) = argument
            .strip_prefix("--body-file=")
            .or_else(|| argument.strip_prefix("-F="))
            .filter(|_| !api)
        {
            args.push(body_file(path)?);
        } else {
            args.push(argument.clone());
        }
    }
    let mut params = json!({ "command": command, "args": args, "raw": api, "native": true });
    if let Some(fields) = json_fields {
        params["jsonFields"] = json!(fields);
    }
    let request = json!({
        "id": "github-api",
        "method": "security.github.command",
        "agentCapabilityToken": token,
        "params": params
    });
    serde_json::to_writer(&mut socket, &request)
        .map_err(|_| "Could not send the GitHub workspace request")?;
    socket
        .write_all(b"\n")
        .map_err(|_| "Could not send the GitHub workspace request")?;
    let mut reader = BufReader::new(socket);
    let mut line = Vec::new();
    reader
        .by_ref()
        .take(FRAME_LIMIT + 1)
        .read_until(b'\n', &mut line)
        .map_err(|_| "Could not read the GitHub workspace response")?;
    if line.len() as u64 > FRAME_LIMIT || line.last() != Some(&b'\n') {
        return Err("Invalid GitHub workspace response frame".into());
    }
    let response: Value =
        serde_json::from_slice(&line).map_err(|_| "Invalid GitHub workspace response")?;
    if response["ok"].as_bool() != Some(true) {
        return Err(response["error"]["message"]
            .as_str()
            .unwrap_or("The GitHub workspace broker refused the request")
            .to_owned());
    }
    let graphql = api
        && args
            .iter()
            .any(|endpoint| matches!(endpoint.as_str(), "graphql" | "/graphql"));
    if response["result"]["format"].as_str() == Some("byte-stream") {
        return stream_body(&mut reader, graphql);
    }
    let data = &response["result"]["data"];
    let mut stdout = io::stdout().lock();
    let written = match response["result"]["format"].as_str() {
        Some("status") => writeln!(
            stdout,
            "Logged in to github.com account {}",
            data["login"].as_str().unwrap_or("(unknown)")
        ),
        Some("url") => writeln!(
            stdout,
            "{}",
            data["html_url"]
                .as_str()
                .unwrap_or("GitHub operation completed")
        ),
        Some("text") => stdout.write_all(data.as_str().unwrap_or_default().as_bytes()),
        Some("raw") => writeln!(stdout, "{}", data.as_str().unwrap_or_default()),
        _ if json_fields.is_some() => writeln!(stdout, "{data}"),
        _ => writeln!(stdout, "{data:#}"),
    };
    written.map_err(|_| "Could not write the GitHub response")?;
    if let Some(raw) = data.as_str() {
        if graphql && serde_json::from_str::<Value>(raw).is_ok_and(|data| data["errors"].is_array())
        {
            return Ok(ExitCode::FAILURE);
        }
    }
    Ok(match response["result"]["exitCode"].as_u64() {
        Some(1) => ExitCode::FAILURE,
        Some(8) => ExitCode::from(8),
        _ => ExitCode::SUCCESS,
    })
}

fn stream_body(reader: &mut impl Read, graphql: bool) -> Result<ExitCode, String> {
    let mut stdout = io::stdout().lock();
    let mut total = 0;
    let mut graphql_body = Vec::new();
    let mut buffer = [0; 8192];
    loop {
        let mut length = [0; 4];
        reader
            .read_exact(&mut length)
            .map_err(|_| "The GitHub response stream ended early")?;
        let mut remaining = u32::from_be_bytes(length) as usize;
        if remaining == 0 {
            break;
        }
        total += remaining;
        if total > STREAM_LIMIT {
            return Err("The GitHub response stream exceeds the workspace limit".into());
        }
        while remaining > 0 {
            let read_length = remaining.min(buffer.len());
            let bytes = &mut buffer[..read_length];
            reader
                .read_exact(bytes)
                .map_err(|_| "The GitHub response stream ended early")?;
            stdout
                .write_all(bytes)
                .map_err(|_| "Could not write the GitHub response")?;
            if graphql {
                graphql_body.extend_from_slice(bytes);
            }
            remaining -= read_length;
        }
    }
    if graphql
        && serde_json::from_slice::<Value>(&graphql_body)
            .is_ok_and(|data| data["errors"].is_array())
    {
        return Ok(ExitCode::FAILURE);
    }
    Ok(ExitCode::SUCCESS)
}
