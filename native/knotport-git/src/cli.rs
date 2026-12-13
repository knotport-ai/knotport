use crate::types::{
    AheadBehind, BlobBatchResult, BlobReadResult, ExecutionEngine, FallbackReason, FileStatus,
    GitError, HeadInfo, RefEntry, RefListResult, StagingArea, StatusEntry, StatusOptions,
    StatusSnapshot, UpstreamStatus,
};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const MAX_UNTRACKED_LINE_COUNT_BYTES: u64 = 2 * 1024 * 1024;
const DEFAULT_CLI_TIMEOUT: Duration = Duration::from_secs(30);
const DEFAULT_WRITE_CLI_TIMEOUT: Duration = Duration::from_secs(120);

/// Runs a spawned command while concurrently draining stdout/stderr (and optionally writing stdin),
/// enforcing a hard timeout that kills and reaps the child so zero pipe deadlocks or zombies occur.
pub(crate) fn run_command_with_timeout(
    mut cmd: Command,
    stdin_payload: Option<Vec<u8>>,
    timeout: Duration,
) -> Result<Output, GitError> {
    cmd.stdin(if stdin_payload.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    let mut child = cmd.spawn()?;

    let stdin_handle = stdin_payload.and_then(|bytes| {
        child.stdin.take().map(|mut stdin| {
            thread::spawn(move || {
                let _ = stdin.write_all(&bytes);
                drop(stdin);
            })
        })
    });

    let stdout_handle = child.stdout.take().map(|mut stdout| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = stdout.read_to_end(&mut buf);
            buf
        })
    });

    let stderr_handle = child.stderr.take().map(|mut stderr| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = stderr.read_to_end(&mut buf);
            buf
        })
    });

    let deadline = Instant::now() + timeout;
    let mut poll_ms = 1u64;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                let now = Instant::now();
                if now >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = stdin_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stdout_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stderr_handle {
                        let _ = h.join();
                    }
                    return Err(GitError::TimedOut {
                        timeout_ms: timeout.as_millis() as u64,
                    });
                }
                let remaining = deadline.saturating_duration_since(now);
                thread::sleep(Duration::from_millis(poll_ms).min(remaining));
                poll_ms = (poll_ms * 2).min(10);
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                if let Some(h) = stdin_handle {
                    let _ = h.join();
                }
                if let Some(h) = stdout_handle {
                    let _ = h.join();
                }
                if let Some(h) = stderr_handle {
                    let _ = h.join();
                }
                return Err(GitError::Io(err));
            }
        }
    };

    if let Some(h) = stdin_handle {
        let _ = h.join();
    }
    let stdout = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

fn run_git(worktree_path: &Path, args: &[&str]) -> Result<Output, GitError> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(worktree_path)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");
    run_command_with_timeout(cmd, None, DEFAULT_CLI_TIMEOUT)
}

fn run_git_checked(worktree_path: &Path, args: &[&str]) -> Result<Vec<u8>, GitError> {
    let out = run_git(worktree_path, args)?;
    if !out.status.success() {
        return Err(GitError::CliFailed {
            code: out.status.code(),
            stderr: String::from_utf8_lossy(&out.stderr).trim().to_string(),
        });
    }
    Ok(out.stdout)
}

/// Executes arbitrary write or network git commands strictly via system `git` CLI.
pub fn run_git_write_or_network(worktree_path: &Path, args: &[&str]) -> Result<Output, GitError> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(worktree_path).args(args);
    let output = run_command_with_timeout(cmd, None, DEFAULT_WRITE_CLI_TIMEOUT)?;
    if !output.status.success() {
        return Err(GitError::CliFailed {
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }
    Ok(output)
}

pub fn cli_head_and_branch(
    worktree_path: &Path,
    reason: FallbackReason,
) -> Result<HeadInfo, GitError> {
    let sym = run_git(worktree_path, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    let branch = if sym.status.success() {
        let name = String::from_utf8_lossy(&sym.stdout).trim().to_string();
        if name.is_empty() {
            None
        } else {
            Some(name)
        }
    } else {
        None
    };

    let head_out = run_git(worktree_path, &["rev-parse", "--verify", "--quiet", "HEAD"])?;
    let head_oid = if head_out.status.success() {
        let oid = String::from_utf8_lossy(&head_out.stdout).trim().to_string();
        if oid.is_empty() {
            None
        } else {
            Some(oid)
        }
    } else {
        None
    };

    let is_unborn = head_oid.is_none();
    let is_detached = !is_unborn && branch.is_none();

    let (upstream_name, upstream_oid) = if branch.is_some() {
        let up_name_out = run_git(
            worktree_path,
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        )?;
        let up_name = if up_name_out.status.success() {
            let s = String::from_utf8_lossy(&up_name_out.stdout).trim().to_string();
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        } else {
            None
        };
        let up_oid = if up_name.is_some() {
            let oid_out = run_git(worktree_path, &["rev-parse", "--verify", "--quiet", "@{u}"])?;
            if oid_out.status.success() {
                let s = String::from_utf8_lossy(&oid_out.stdout).trim().to_string();
                if s.is_empty() {
                    None
                } else {
                    Some(s)
                }
            } else {
                None
            }
        } else {
            None
        };
        (up_name, up_oid)
    } else {
        (None, None)
    };

    Ok(HeadInfo {
        head_oid,
        branch,
        is_detached,
        is_unborn,
        upstream_name,
        upstream_oid,
        engine: ExecutionEngine::GitCli { reason },
    })
}

pub fn cli_for_each_ref(
    worktree_path: &Path,
    prefix: Option<&str>,
    reason: FallbackReason,
) -> Result<RefListResult, GitError> {
    let mut args = vec![
        "for-each-ref",
        "--format=%(refname)%00%(refname:short)%00%(objectname)%00%(symref)",
    ];
    if let Some(p) = prefix {
        if !p.is_empty() {
            args.push(p);
        }
    }
    let stdout = run_git_checked(worktree_path, &args)?;
    let text = String::from_utf8_lossy(&stdout);
    let mut refs = Vec::new();
    for line in text.lines() {
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split('\0');
        let full_name = parts.next().unwrap_or_default().to_string();
        let short_name = parts.next().unwrap_or_default().to_string();
        let oid_raw = parts.next().unwrap_or_default();
        let sym_raw = parts.next().unwrap_or_default();
        let is_symbolic = !sym_raw.is_empty();
        refs.push(RefEntry {
            full_name,
            short_name,
            target_oid: if oid_raw.is_empty() {
                None
            } else {
                Some(oid_raw.to_string())
            },
            is_symbolic,
            symbolic_target: if is_symbolic {
                Some(sym_raw.to_string())
            } else {
                None
            },
        });
    }
    refs.sort();
    Ok(RefListResult {
        refs,
        engine: ExecutionEngine::GitCli { reason },
    })
}

pub fn cli_cat_file_batch(
    worktree_path: &Path,
    oids: &[String],
    reason: FallbackReason,
) -> Result<BlobBatchResult, GitError> {
    if oids.is_empty() {
        return Ok(BlobBatchResult {
            blobs: Vec::new(),
            engine: ExecutionEngine::GitCli { reason },
        });
    }
    let mut stdin_bytes = Vec::with_capacity(oids.len() * 42);
    for oid in oids {
        stdin_bytes.extend_from_slice(oid.as_bytes());
        stdin_bytes.push(b'\n');
    }
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(worktree_path)
        .args(["cat-file", "--batch"])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0");
    let output = run_command_with_timeout(cmd, Some(stdin_bytes), DEFAULT_CLI_TIMEOUT)?;
    if !output.status.success() {
        return Err(GitError::CliFailed {
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }

    let buf = &output.stdout;
    let mut pos = 0usize;
    let mut blobs = Vec::with_capacity(oids.len());
    for req_oid in oids {
        let Some(nl_rel) = buf[pos..].iter().position(|&b| b == b'\n') else {
            blobs.push(BlobReadResult {
                oid: req_oid.clone(),
                found: false,
                object_kind: None,
                size: None,
                content: None,
            });
            continue;
        };
        let header = String::from_utf8_lossy(&buf[pos..pos + nl_rel]);
        pos += nl_rel + 1;
        if header.ends_with(" missing") || header.ends_with(" ambiguous") {
            blobs.push(BlobReadResult {
                oid: req_oid.clone(),
                found: false,
                object_kind: None,
                size: None,
                content: None,
            });
            continue;
        }
        let mut fields = header.split_whitespace();
        let resolved_oid = fields.next().unwrap_or(req_oid).to_string();
        let kind_str = fields.next().unwrap_or("");
        let object_kind = if kind_str.is_empty() {
            None
        } else {
            Some(kind_str.to_string())
        };
        let size: usize = fields
            .next()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        let end = pos.saturating_add(size).min(buf.len());
        let content = buf[pos..end].to_vec();
        pos = end;
        if pos < buf.len() && buf[pos] == b'\n' {
            pos += 1;
        }
        blobs.push(BlobReadResult {
            oid: resolved_oid,
            found: true,
            object_kind,
            size: Some(size as u64),
            content: Some(content),
        });
    }

    Ok(BlobBatchResult {
        blobs,
        engine: ExecutionEngine::GitCli { reason },
    })
}

pub fn cli_rev_list_ahead_behind(
    worktree_path: &Path,
    local_rev: &str,
    upstream_rev: &str,
    reason: FallbackReason,
) -> Result<AheadBehind, GitError> {
    let spec = format!("{local_rev}...{upstream_rev}");
    let stdout = run_git_checked(
        worktree_path,
        &["rev-list", "--left-right", "--count", &spec],
    )?;
    let text = String::from_utf8_lossy(&stdout);
    let mut parts = text.split_whitespace();
    let ahead = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let behind = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    Ok(AheadBehind {
        ahead,
        behind,
        engine: ExecutionEngine::GitCli { reason },
    })
}

pub fn cli_status_with_numstat(
    worktree_path: &Path,
    options: &StatusOptions,
    reason: FallbackReason,
) -> Result<StatusSnapshot, GitError> {
    let stdout = run_git_checked(
        worktree_path,
        &[
            "-c",
            "core.quotePath=false",
            "status",
            "--porcelain=v2",
            "--branch",
            "--untracked-files=all",
            "-z",
        ],
    )?;

    let mut head: Option<String> = None;
    let mut branch: Option<String> = None;
    let mut upstream_name: Option<String> = None;
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let mut entries: Vec<StatusEntry> = Vec::new();

    let mut records = stdout.split(|&b| b == 0).peekable();
    while let Some(raw_rec) = records.next() {
        if raw_rec.is_empty() {
            continue;
        }
        let rec = String::from_utf8_lossy(raw_rec);
        if let Some(rest) = rec.strip_prefix("# branch.oid ") {
            if rest != "(initial)" {
                head = Some(rest.to_string());
            }
        } else if let Some(rest) = rec.strip_prefix("# branch.head ") {
            if rest != "(detached)" {
                branch = Some(rest.to_string());
            }
        } else if let Some(rest) = rec.strip_prefix("# branch.upstream ") {
            upstream_name = Some(rest.to_string());
        } else if let Some(rest) = rec.strip_prefix("# branch.ab ") {
            for tok in rest.split_whitespace() {
                if let Some(a) = tok.strip_prefix('+') {
                    ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = tok.strip_prefix('-') {
                    behind = b.parse().unwrap_or(0);
                }
            }
        } else if rec.starts_with("1 ") {
            // Ordinary changed entry: `1 XY sub mH mI mW hH hI path`
            let mut parts = rec.splitn(9, ' ');
            let _tag = parts.next();
            let xy = parts.next().unwrap_or("..");
            let _sub = parts.next();
            let _mh = parts.next();
            let _mi = parts.next();
            let _mw = parts.next();
            let _hh = parts.next();
            let _hi = parts.next();
            let path = parts.next().unwrap_or("").to_string();
            let bytes = xy.as_bytes();
            let x = bytes.first().copied().unwrap_or(b'.');
            let y = bytes.get(1).copied().unwrap_or(b'.');
            if let Some(st) = porcelain_code_to_status(x) {
                entries.push(StatusEntry {
                    path: path.clone(),
                    status: st,
                    area: StagingArea::Staged,
                    old_path: None,
                    added: None,
                    removed: None,
                });
            }
            if let Some(st) = porcelain_code_to_status(y) {
                entries.push(StatusEntry {
                    path,
                    status: st,
                    area: StagingArea::Unstaged,
                    old_path: None,
                    added: None,
                    removed: None,
                });
            }
        } else if rec.starts_with("2 ") {
            // Renamed/copied entry: `2 XY sub mH mI mW hH hI Xscore path\0origPath`
            let mut parts = rec.splitn(10, ' ');
            let _tag = parts.next();
            let xy = parts.next().unwrap_or("..");
            let _sub = parts.next();
            let _mh = parts.next();
            let _mi = parts.next();
            let _mw = parts.next();
            let _hh = parts.next();
            let _hi = parts.next();
            let _score = parts.next();
            let path = parts.next().unwrap_or("").to_string();
            let orig_path = records
                .next()
                .map(|b| String::from_utf8_lossy(b).into_owned());
            let bytes = xy.as_bytes();
            let x = bytes.first().copied().unwrap_or(b'.');
            let y = bytes.get(1).copied().unwrap_or(b'.');
            if let Some(st) = porcelain_code_to_status(x) {
                entries.push(StatusEntry {
                    path: path.clone(),
                    status: st,
                    area: StagingArea::Staged,
                    old_path: if matches!(st, FileStatus::Renamed | FileStatus::Copied) {
                        orig_path.clone()
                    } else {
                        None
                    },
                    added: None,
                    removed: None,
                });
            }
            if let Some(st) = porcelain_code_to_status(y) {
                entries.push(StatusEntry {
                    path,
                    status: st,
                    area: StagingArea::Unstaged,
                    old_path: if matches!(st, FileStatus::Renamed | FileStatus::Copied) {
                        orig_path
                    } else {
                        None
                    },
                    added: None,
                    removed: None,
                });
            }
        } else if let Some(path) = rec.strip_prefix("? ") {
            // Stop recursion immediately on nested `.worktrees/` paths.
            if is_inside_nested_worktrees(path) {
                continue;
            }
            entries.push(StatusEntry {
                path: path.to_string(),
                status: FileStatus::Untracked,
                area: StagingArea::Untracked,
                old_path: None,
                added: None,
                removed: None,
            });
        }
    }

    if options.include_line_stats && !entries.is_empty() {
        let has_staged = entries.iter().any(|e| e.area == StagingArea::Staged);
        let has_unstaged = entries.iter().any(|e| e.area == StagingArea::Unstaged);
        let has_staged_renames = entries.iter().any(|e| {
            e.area == StagingArea::Staged
                && matches!(e.status, FileStatus::Renamed | FileStatus::Copied)
        });
        let has_unstaged_renames = entries.iter().any(|e| {
            e.area == StagingArea::Unstaged
                && matches!(e.status, FileStatus::Renamed | FileStatus::Copied)
        });

        let staged_stats = if has_staged {
            run_cli_numstat(worktree_path, true, has_staged_renames).unwrap_or_default()
        } else {
            HashMap::new()
        };
        let unstaged_stats = if has_unstaged {
            run_cli_numstat(worktree_path, false, has_unstaged_renames).unwrap_or_default()
        } else {
            HashMap::new()
        };

        for entry in &mut entries {
            match entry.area {
                StagingArea::Staged => {
                    if let Some((a, r)) = staged_stats.get(&entry.path) {
                        entry.added = *a;
                        entry.removed = *r;
                    }
                }
                StagingArea::Unstaged => {
                    if let Some((a, r)) = unstaged_stats.get(&entry.path) {
                        entry.added = *a;
                        entry.removed = *r;
                    }
                }
                StagingArea::Untracked => {
                    let abs = worktree_path.join(&entry.path);
                    entry.added = count_untracked_file_lines(&abs);
                    entry.removed = None;
                }
            }
        }
    }

    entries.sort();

    Ok(StatusSnapshot {
        head,
        branch,
        upstream: UpstreamStatus {
            has_upstream: upstream_name.is_some(),
            upstream_name,
            ahead,
            behind,
        },
        entries,
        engine: ExecutionEngine::GitCli { reason },
    })
}

fn porcelain_code_to_status(code: u8) -> Option<FileStatus> {
    match code {
        b'M' | b'T' => Some(FileStatus::Modified),
        b'A' => Some(FileStatus::Added),
        b'D' => Some(FileStatus::Deleted),
        b'R' => Some(FileStatus::Renamed),
        b'C' => Some(FileStatus::Copied),
        _ => None,
    }
}

pub(crate) fn is_inside_nested_worktrees(rel_path: &str) -> bool {
    rel_path == ".worktrees"
        || rel_path.starts_with(".worktrees/")
        || rel_path.contains("/.worktrees/")
        || rel_path.ends_with("/.worktrees")
}

type NumstatCounts = (Option<u64>, Option<u64>);

fn run_cli_numstat(
    worktree_path: &Path,
    cached: bool,
    detect_renames: bool,
) -> Result<HashMap<String, NumstatCounts>, GitError> {
    let mut args = vec![
        "-c",
        "core.quotePath=false",
        "-c",
        "diff.autoRefreshIndex=false",
        "diff",
        "-z",
    ];
    if cached {
        args.push("--cached");
    }
    args.push("--numstat");
    args.push(if detect_renames { "-M" } else { "--no-renames" });

    let stdout = run_git_checked(worktree_path, &args)?;
    let mut map = HashMap::new();
    let mut iter = stdout.split(|&b| b == 0);
    while let Some(raw) = iter.next() {
        if raw.is_empty() {
            continue;
        }
        let rec = String::from_utf8_lossy(raw);
        let mut parts = rec.splitn(3, '\t');
        let added_s = parts.next().unwrap_or("-");
        let removed_s = parts.next().unwrap_or("-");
        let path_part = parts.next().unwrap_or("");
        let path = if path_part.is_empty() {
            // `-z` rename format: "added\tremoved\t\0old\0new\0"
            let _old = iter.next();
            iter.next()
                .map(|b| String::from_utf8_lossy(b).into_owned())
                .unwrap_or_default()
        } else {
            path_part.to_string()
        };
        if path.is_empty() {
            continue;
        }
        let added = if added_s == "-" {
            None
        } else {
            added_s.parse::<u64>().ok()
        };
        let removed = if removed_s == "-" {
            None
        } else {
            removed_s.parse::<u64>().ok()
        };
        map.insert(path, (added, removed));
    }
    Ok(map)
}

/// Counts additions for an untracked file matching Knotport's `git-uncommitted-line-stats.ts`.
pub(crate) fn count_untracked_file_lines(abs_path: &Path) -> Option<u64> {
    let meta = std::fs::symlink_metadata(abs_path).ok()?;
    if meta.file_type().is_symlink() {
        return Some(1);
    }
    if !meta.is_file() || meta.len() > MAX_UNTRACKED_LINE_COUNT_BYTES {
        return None;
    }
    let bytes = std::fs::read(abs_path).ok()?;
    if is_binary_buffer(&bytes) {
        return None;
    }
    if bytes.is_empty() {
        return Some(0);
    }
    let newlines = bytes.iter().filter(|&&b| b == b'\n').count() as u64;
    if bytes.last() == Some(&b'\n') {
        Some(newlines)
    } else {
        Some(newlines + 1)
    }
}

/// Matches Git's `buffer_is_binary`: NUL byte within the first 8000 bytes.
pub(crate) fn is_binary_buffer(bytes: &[u8]) -> bool {
    let check_len = bytes.len().min(8000);
    bytes[..check_len].contains(&0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timeout_kills_and_reaps_hanging_subprocess_without_zombie() {
        let cmd = if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.args(["/C", "ping -n 30 127.0.0.1 >nul"]);
            c
        } else {
            let mut c = Command::new("sleep");
            c.arg("30");
            c
        };
        let started = Instant::now();
        let err = run_command_with_timeout(cmd, None, Duration::from_millis(80))
            .expect_err("hanging child must time out");
        assert!(matches!(err, GitError::TimedOut { .. }), "unexpected err: {err:?}");
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "timeout kill/reap took too long: {:?}",
            started.elapsed()
        );
    }

    #[test]
    fn cli_cat_file_batch_handles_large_batches_above_os_pipe_buffer_without_deadlock() {
        let dir = tempfile::TempDir::new().unwrap();
        let init = Command::new("git")
            .arg("-C")
            .arg(dir.path())
            .args(["init", "-q"])
            .status()
            .unwrap();
        assert!(init.success());
        let hash = Command::new("git")
            .arg("-C")
            .arg(dir.path())
            .args(["hash-object", "-w", "--stdin"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let payload = "a".repeat(2048);
        hash.stdin.as_ref().unwrap().write_all(payload.as_bytes()).unwrap();
        let out = hash.wait_with_output().unwrap();
        assert!(out.status.success());
        let oid = String::from_utf8_lossy(&out.stdout).trim().to_string();

        // 256 KiB+ of stdout combined with >80 KiB of stdin exceeds macOS/Linux 64 KiB pipe buffers.
        let oids: Vec<String> = vec![oid; 2500];
        let batch = cli_cat_file_batch(dir.path(), &oids, FallbackReason::FeatureFlagDisabled)
            .expect("large cat-file --batch must not deadlock on full pipes");
        assert_eq!(batch.blobs.len(), 2500);
        assert!(batch.blobs.iter().all(|b| b.found && b.size == Some(2048)));
    }
}
