use crate::pty_bridge::{
    write_evt_data, BackpressureConfig, CoalescedPtyReader, PtyStreamEvent,
};
use knotport_git::{
    ExecutionEngine, GitMode, GitService, GitServiceConfig, Priority, SchedulerConfig,
    StatusOptions,
};
use knotport_journal::{
    open_and_migrate_writer_db, JournalItemWrite, JournalStore, PageQuery, WriteCommand,
};
use rusqlite::params;
use serde::Serialize;
use std::fs;
use std::io::{self, Write};
#[cfg(unix)]
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Barrier};
use std::thread;
use std::time::{Duration, Instant};
use tempfile::TempDir;

#[derive(Debug, Clone)]
pub struct BenchConfig {
    pub json_out: Option<PathBuf>,
    pub worktrees: usize,
    pub journal_rows: usize,
    pub pty_megabytes: usize,
}

impl Default for BenchConfig {
    fn default() -> Self {
        Self {
            json_out: None,
            worktrees: 50,
            journal_rows: 3_200_000,
            pty_megabytes: 50,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencySummaryMs {
    pub count: usize,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    pub os: String,
    pub arch: String,
    pub cpu_cores: usize,
    pub rust_profile: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBenchReport {
    pub worktrees: usize,
    pub scheduler_concurrency: usize,
    pub parity_checked_worktrees: usize,
    pub parity_mismatches: usize,
    pub gix_scan_total_ms: f64,
    pub gix_per_worktree: LatencySummaryMs,
    pub cli_full_concurrency_total_ms: f64,
    pub cli_full_per_worktree: LatencySummaryMs,
    pub cli_concurrency_2_total_ms: f64,
    pub cli_concurrency_2_per_worktree: LatencySummaryMs,
    pub speedup_vs_cli_full: f64,
    pub speedup_vs_cli_concurrency_2: f64,
    pub blob_batch_count: usize,
    pub gix_blob_batch_ms: f64,
    pub cli_blob_batch_ms: f64,
    pub blob_batch_speedup: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalLevelReport {
    pub concurrent_writers: usize,
    pub elapsed_ms: f64,
    pub writes_per_sec: f64,
    pub steps_per_sec: f64,
    pub bulk_write_latency: LatencySummaryMs,
    pub urgent_probe_latency: LatencySummaryMs,
    pub large_window_read_400_rows: LatencySummaryMs,
    pub avg_window_read_bytes: usize,
    pub batches_committed: u64,
    pub requests_committed: u64,
    pub sqlite_busy_errors: u64,
    pub checkpoints_completed: u64,
    pub peak_rss_mib: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalBenchReport {
    pub seeded_rows: usize,
    pub seed_elapsed_ms: f64,
    pub db_size_mib: f64,
    pub levels: Vec<JournalLevelReport>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyBenchReport {
    pub total_bytes: usize,
    pub raw_chunk_bytes: usize,
    pub elapsed_ms: f64,
    pub throughput_mib_per_sec: f64,
    pub raw_frames_read: u64,
    pub coalesced_frames_emitted: u64,
    pub coalescing_ratio: f64,
    pub high_watermark_pauses: u64,
    pub low_watermark_resumes: u64,
    pub flush_latency: LatencySummaryMs,
    pub json_vec_u8_baseline_ms: f64,
    pub json_vec_u8_throughput_mib_per_sec: f64,
    pub speedup_vs_json_vec_u8: f64,
    pub peak_rss_mib: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullBenchReport {
    pub host: HostInfo,
    pub git: GitBenchReport,
    pub journal: JournalBenchReport,
    pub pty_bridge: PtyBenchReport,
    pub final_peak_rss_mib: f64,
}

fn summarize_ms(samples: &[f64]) -> LatencySummaryMs {
    if samples.is_empty() {
        return LatencySummaryMs {
            count: 0,
            p50_ms: 0.0,
            p95_ms: 0.0,
            p99_ms: 0.0,
            max_ms: 0.0,
        };
    }
    let mut sorted = samples.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let q = |p: f64| -> f64 {
        let idx = ((sorted.len() as f64) * p).floor() as usize;
        round3(sorted[idx.min(sorted.len() - 1)])
    };
    LatencySummaryMs {
        count: sorted.len(),
        p50_ms: q(0.50),
        p95_ms: q(0.95),
        p99_ms: q(0.99),
        max_ms: round3(*sorted.last().unwrap()),
    }
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

#[cfg(unix)]
fn peak_rss_mib() -> f64 {
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::zeroed();
    // SAFETY: valid pointer to initialized rusage struct for RUSAGE_SELF.
    let rc = unsafe { libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) };
    if rc != 0 {
        return 0.0;
    }
    // SAFETY: getrusage succeeded and initialized `usage`.
    let ru = unsafe { usage.assume_init() };
    let bytes = if cfg!(target_os = "macos") {
        ru.ru_maxrss as f64
    } else {
        (ru.ru_maxrss as f64) * 1024.0
    };
    round3(bytes / (1024.0 * 1024.0))
}

#[cfg(not(unix))]
fn peak_rss_mib() -> f64 {
    0.0
}

fn run_git_cmd(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "Knotport Bench")
        .env("GIT_AUTHOR_EMAIL", "bench@knotport.local")
        .env("GIT_COMMITTER_NAME", "Knotport Bench")
        .env("GIT_COMMITTER_EMAIL", "bench@knotport.local")
        .output()
        .map_err(|e| format!("spawn git {:?}: {e}", args))?;
    if !out.status.success() {
        return Err(format!(
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

async fn run_git_benchmark(worktree_count: usize) -> Result<GitBenchReport, String> {
    eprintln!("[bench:git] creating temp fixture with {worktree_count} linked worktrees...");
    let tmp = TempDir::new().map_err(|e| e.to_string())?;
    let origin = tmp.path().join("origin.git");
    let main_repo = tmp.path().join("main-repo");
    fs::create_dir_all(&origin).map_err(|e| e.to_string())?;
    fs::create_dir_all(&main_repo).map_err(|e| e.to_string())?;

    run_git_cmd(&origin, &["init", "--bare", "-b", "main"])?;
    run_git_cmd(&main_repo, &["init", "-b", "main"])?;
    run_git_cmd(&main_repo, &["config", "user.name", "Knotport Bench"])?;
    run_git_cmd(&main_repo, &["config", "user.email", "bench@knotport.local"])?;
    run_git_cmd(
        &main_repo,
        &["remote", "add", "origin", origin.to_str().unwrap()],
    )?;

    fs::create_dir_all(main_repo.join("src")).map_err(|e| e.to_string())?;
    let mut blob_paths = Vec::new();
    for i in 0..100 {
        let rel = format!("src/mod_{i:03}.rs");
        let body = format!(
            "// module {i}\npub fn compute_{i}(x: i64) -> i64 {{\n    x.wrapping_mul({}).wrapping_add({})\n}}\n",
            i + 3,
            i * 7
        );
        fs::write(main_repo.join(&rel), body).map_err(|e| e.to_string())?;
        blob_paths.push(rel);
    }
    run_git_cmd(&main_repo, &["add", "."])?;
    run_git_cmd(&main_repo, &["commit", "-m", "initial fixture"])?;
    run_git_cmd(&main_repo, &["push", "-u", "origin", "main"])?;

    let mut blob_oids = Vec::with_capacity(blob_paths.len());
    for rel in &blob_paths {
        let oid = run_git_cmd(&main_repo, &["rev-parse", &format!("HEAD:{rel}")])?;
        blob_oids.push(oid);
    }

    let mut worktrees = Vec::with_capacity(worktree_count);
    for idx in 0..worktree_count {
        let wt_path = tmp.path().join(format!("wt-{idx:02}"));
        let branch = format!("bench/wt-{idx:02}");
        run_git_cmd(
            &main_repo,
            &[
                "worktree",
                "add",
                "-b",
                &branch,
                wt_path.to_str().unwrap(),
                "origin/main",
            ],
        )?;
        // Add 1 local commit so ahead=1 relative to origin/main.
        fs::write(
            wt_path.join(format!("src/wt_{idx:02}.rs")),
            format!("pub const WT_ID: usize = {idx};\n"),
        )
        .map_err(|e| e.to_string())?;
        run_git_cmd(&wt_path, &["add", "."])?;
        run_git_cmd(&wt_path, &["commit", "-m", &format!("wt {idx} commit")])?;

        // Dirty staged + unstaged + untracked + nested `.worktrees/` boundary.
        fs::write(
            wt_path.join("src/mod_000.rs"),
            format!("// staged edit {idx}\nline2\nline3\n"),
        )
        .map_err(|e| e.to_string())?;
        run_git_cmd(&wt_path, &["add", "src/mod_000.rs"])?;
        fs::write(
            wt_path.join("src/mod_001.rs"),
            format!("// unstaged edit {idx}\nline_a\nline_b\n"),
        )
        .map_err(|e| e.to_string())?;
        fs::write(
            wt_path.join("untracked_note.txt"),
            format!("untracked line 1 ({idx})\nuntracked line 2\n"),
        )
        .map_err(|e| e.to_string())?;
        fs::create_dir_all(wt_path.join(".worktrees/nested")).map_err(|e| e.to_string())?;
        fs::write(wt_path.join(".worktrees/nested/skip.txt"), "skip\n")
            .map_err(|e| e.to_string())?;

        worktrees.push(wt_path);
    }

    let full_service = GitService::new(GitServiceConfig::default());
    let scheduler_concurrency = full_service.scheduler().max_concurrency();

    let scan_all = |service: GitService, mode: GitMode, wts: Vec<PathBuf>| async move {
        let total_start = Instant::now();
        let mut handles = Vec::with_capacity(wts.len());
        for wt in wts {
            let svc = service.clone();
            handles.push(tokio::spawn(async move {
                let t0 = Instant::now();
                let status = svc
                    .status_with_numstat(
                        &wt,
                        StatusOptions {
                            include_line_stats: true,
                            wsl_distro: None,
                            mode_override: Some(mode),
                        },
                        Priority::Background,
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                let _head = svc
                    .head_and_branch(&wt, Priority::Background, None, Some(mode))
                    .await
                    .map_err(|e| e.to_string())?;
                let _ab = svc
                    .rev_list_ahead_behind(&wt, "HEAD", "origin/main", Priority::Background, None, Some(mode))
                    .await
                    .map_err(|e| e.to_string())?;
                Ok::<_, String>((t0.elapsed().as_secs_f64() * 1000.0, status))
            }));
        }
        let mut latencies = Vec::with_capacity(handles.len());
        let mut snapshots = Vec::with_capacity(handles.len());
        for h in handles {
            let (ms, snap) = h.await.map_err(|e| e.to_string())??;
            latencies.push(ms);
            snapshots.push(snap);
        }
        Ok::<_, String>((total_start.elapsed().as_secs_f64() * 1000.0, latencies, snapshots))
    };

    // Warmup 1 pass on first worktree.
    let _ = full_service
        .status_with_numstat(&worktrees[0], StatusOptions::default(), Priority::Interactive)
        .await;

    eprintln!("[bench:git] running gix full scan across {worktree_count} worktrees (concurrency={scheduler_concurrency})...");
    let (gix_total_ms, gix_latencies, gix_snaps) =
        scan_all(full_service.clone(), GitMode::Auto, worktrees.clone()).await?;
    for snap in &gix_snaps {
        if snap.engine != ExecutionEngine::Gix {
            return Err(format!("expected gix engine, got {:?}", snap.engine));
        }
    }

    eprintln!("[bench:git] running git CLI full scan (concurrency={scheduler_concurrency})...");
    let (cli_full_total_ms, cli_full_latencies, cli_snaps) =
        scan_all(full_service.clone(), GitMode::CliOnly, worktrees.clone()).await?;

    // Field-by-field parity check across all 50 worktrees.
    let mut parity_mismatches = 0usize;
    for (g, c) in gix_snaps.iter().zip(cli_snaps.iter()) {
        if g.normalized_for_parity() != c.normalized_for_parity() {
            parity_mismatches += 1;
        }
    }

    eprintln!("[bench:git] running git CLI full scan at legacy concurrency=2...");
    let c2_service = GitService::new(GitServiceConfig {
        mode: GitMode::CliOnly,
        scheduler: SchedulerConfig {
            max_concurrency: 2,
            ..SchedulerConfig::default()
        },
    });
    let (cli_c2_total_ms, cli_c2_latencies, _) =
        scan_all(c2_service, GitMode::CliOnly, worktrees.clone()).await?;

    // 100-blob batch read comparison.
    let t_gix_blob = Instant::now();
    let gix_blobs = full_service
        .cat_file_batch(
            &main_repo,
            blob_oids.clone(),
            Priority::Interactive,
            None,
            Some(GitMode::Auto),
        )
        .await
        .map_err(|e| e.to_string())?;
    let gix_blob_ms = t_gix_blob.elapsed().as_secs_f64() * 1000.0;

    let t_cli_blob = Instant::now();
    let cli_blobs = full_service
        .cat_file_batch(
            &main_repo,
            blob_oids,
            Priority::Interactive,
            None,
            Some(GitMode::CliOnly),
        )
        .await
        .map_err(|e| e.to_string())?;
    let cli_blob_ms = t_cli_blob.elapsed().as_secs_f64() * 1000.0;
    if gix_blobs.blobs != cli_blobs.blobs {
        return Err("blob batch parity mismatch during benchmark".into());
    }

    Ok(GitBenchReport {
        worktrees: worktree_count,
        scheduler_concurrency,
        parity_checked_worktrees: worktree_count,
        parity_mismatches,
        gix_scan_total_ms: round3(gix_total_ms),
        gix_per_worktree: summarize_ms(&gix_latencies),
        cli_full_concurrency_total_ms: round3(cli_full_total_ms),
        cli_full_per_worktree: summarize_ms(&cli_full_latencies),
        cli_concurrency_2_total_ms: round3(cli_c2_total_ms),
        cli_concurrency_2_per_worktree: summarize_ms(&cli_c2_latencies),
        speedup_vs_cli_full: round3(cli_full_total_ms / gix_total_ms.max(0.001)),
        speedup_vs_cli_concurrency_2: round3(cli_c2_total_ms / gix_total_ms.max(0.001)),
        blob_batch_count: gix_blobs.blobs.len(),
        gix_blob_batch_ms: round3(gix_blob_ms),
        cli_blob_batch_ms: round3(cli_blob_ms),
        blob_batch_speedup: round3(cli_blob_ms / gix_blob_ms.max(0.001)),
    })
}

fn seed_journal_fixture(db_path: &Path, total_rows: usize) -> Result<f64, String> {
    let t0 = Instant::now();
    let conn = open_and_migrate_writer_db(db_path).map_err(|e| e.to_string())?;
    // Speed up temp fixture seeding only; production PRAGMAs are restored when JournalStore opens.
    conn.execute_batch("PRAGMA synchronous = OFF; PRAGMA wal_autocheckpoint = 0;")
        .map_err(|e| e.to_string())?;

    let template_items: usize = 400;
    let copies = total_rows.div_ceil(template_items);

    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence) VALUES('template','w','epoch',400,1)",
        [],
    )
    .map_err(|e| e.to_string())?;
    {
        let mut insert_item = conn
            .prepare(
                "INSERT INTO journal_items(session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,kind,message_role,payload_json) VALUES('template','epoch',?1,?2,1,?3,0,1,'message','assistant',?4)",
            )
            .map_err(|e| e.to_string())?;
        for i in 0..template_items {
            let payload = format!(
                r#"{{"kind":"message","role":"assistant","blocks":[{{"type":"text","text":"seed-row-{i:04} realistic compact assistant message payload for 3.2M journal benchmark"}}],"completedAt":1700000000000}}"#
            );
            insert_item
                .execute(params![format!("tpl-{i:04}"), i as i64, (i + 1) as i64, payload])
                .map_err(|e| e.to_string())?;
        }
    }
    conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;

    let mut seeded_sessions = 0usize;
    let chunk = 100usize;
    while seeded_sessions < copies {
        let end = (seeded_sessions + chunk).min(copies);
        conn.execute_batch("BEGIN IMMEDIATE")
            .map_err(|e| e.to_string())?;
        {
            let mut copy_chat = conn
                .prepare_cached(
                    "INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence) VALUES(?1,'w','epoch',400,1)",
                )
                .map_err(|e| e.to_string())?;
            let mut copy_items = conn
                .prepare_cached(
                    "INSERT INTO journal_items(session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,kind,message_role,payload_json) SELECT ?1,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,kind,message_role,payload_json FROM journal_items WHERE session_id='template'",
                )
                .map_err(|e| e.to_string())?;
            for c in seeded_sessions..end {
                let sid = format!("seed-{c:05}");
                copy_chat.execute(params![sid]).map_err(|e| e.to_string())?;
                copy_items.execute(params![sid]).map_err(|e| e.to_string())?;
            }
        }
        conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        seeded_sessions = end;
        if seeded_sessions.is_multiple_of(2000) || seeded_sessions == copies {
            eprintln!(
                "[bench:journal] seeded {seeded_sessions}/{copies} sessions ({} rows, {:.1}s)",
                seeded_sessions * template_items,
                t0.elapsed().as_secs_f64()
            );
        }
    }

    // Fold WAL cleanly before reopening with production JournalStore PRAGMAs.
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
        .map_err(|e| e.to_string())?;
    drop(conn);
    Ok(t0.elapsed().as_secs_f64() * 1000.0)
}

fn run_journal_benchmark(target_rows: usize) -> Result<JournalBenchReport, String> {
    let tmp = TempDir::new().map_err(|e| e.to_string())?;
    let db_path = tmp.path().join("agent-session-domain.db");
    eprintln!("[bench:journal] seeding {target_rows} rows into temp DB {}...", db_path.display());
    let seed_elapsed_ms = seed_journal_fixture(&db_path, target_rows)?;
    let db_size_mib = fs::metadata(&db_path)
        .map(|m| round3(m.len() as f64 / (1024.0 * 1024.0)))
        .unwrap_or(0.0);

    let store = Arc::new(JournalStore::open(&db_path, 8).map_err(|e| e.to_string())?);
    let seeded_rows = store
        .readers()
        .total_item_rows()
        .map_err(|e| e.to_string())? as usize;

    let mut levels = Vec::new();
    for concurrency in [1usize, 25, 50] {
        eprintln!("[bench:journal] running {concurrency}-concurrent-writer burst + 400-row WAL window reads...");
        let before = store.writer().metrics();
        let writes_per_writer = match concurrency {
            1 => 200,
            25 => 40,
            _ => 30,
        };
        let reader_count = 4usize;
        let stop_aux = Arc::new(AtomicBool::new(false));
        let barrier = Arc::new(Barrier::new(concurrency + reader_count + 1));

        let started = Instant::now();
        let mut writer_handles = Vec::with_capacity(concurrency);
        for w_idx in 0..concurrency {
            let store = store.clone();
            let barrier = barrier.clone();
            writer_handles.push(thread::spawn(move || {
                let mut lats = Vec::with_capacity(writes_per_writer);
                let sid = format!("burst-{concurrency}-{w_idx}");
                let body = "stream-token ".repeat(48);
                barrier.wait();
                for step_i in 0..writes_per_writer {
                    let t0 = Instant::now();
                    let cmd = WriteCommand {
                        session_id: sid.clone(),
                        workspace_id: "w".into(),
                        epoch: "epoch".into(),
                        urgent: false,
                        saved_at: 1_700_000_000_000 + step_i as i64,
                        steps: vec![JournalItemWrite {
                            item_id: format!("b-{concurrency}-{w_idx}-{step_i}"),
                            ordinal: step_i as i64,
                            revision: 1,
                            sequence: step_i as i64 + 1,
                            sequence_index: 0,
                            owner_fence: 1,
                            kind: Some("message".into()),
                            message_role: Some("assistant".into()),
                            payload_json: format!(
                                r#"{{"kind":"message","role":"assistant","text":"{body}"}}"#
                            ),
                            wire_json: None,
                        }],
                    };
                    store.write(cmd).expect("bulk write");
                    lats.push(t0.elapsed().as_secs_f64() * 1000.0);
                }
                lats
            }));
        }

        // Urgent probe thread measuring send-critical write latency under concurrent bulk burst.
        let urgent_handle = {
            let store = store.clone();
            let barrier = barrier.clone();
            let stop = stop_aux.clone();
            thread::spawn(move || {
                let mut lats = Vec::new();
                barrier.wait();
                let mut idx = 0i64;
                while !stop.load(Ordering::Acquire) || idx < 25 {
                    let t0 = Instant::now();
                    let cmd = WriteCommand {
                        session_id: format!("probe-{concurrency}"),
                        workspace_id: "w".into(),
                        epoch: "epoch".into(),
                        urgent: true,
                        saved_at: 1_700_000_000_000 + idx,
                        steps: vec![JournalItemWrite {
                            item_id: format!("probe-{concurrency}-{idx}"),
                            ordinal: idx,
                            revision: 1,
                            sequence: idx + 1,
                            sequence_index: 0,
                            owner_fence: 1,
                            kind: Some("status".into()),
                            message_role: Some("assistant".into()),
                            payload_json: format!(
                                r#"{{"kind":"status","text":"urgent-send-{idx}"}}"#
                            ),
                            wire_json: None,
                        }],
                    };
                    store.write(cmd).expect("urgent write");
                    lats.push(t0.elapsed().as_secs_f64() * 1000.0);
                    idx += 1;
                    if idx >= 80 && stop.load(Ordering::Acquire) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(5));
                }
                lats
            })
        };

        // 4 concurrent WAL reader threads doing 400-row raw UTF-8 JSON window reads on seeded sessions.
        let mut reader_handles = Vec::with_capacity(reader_count);
        let seeded_sessions_max = (target_rows.div_ceil(400)).max(1);
        for r_idx in 0..reader_count {
            let store = store.clone();
            let barrier = barrier.clone();
            let stop = stop_aux.clone();
            reader_handles.push(thread::spawn(move || {
                let mut lats = Vec::new();
                let mut total_bytes = 0usize;
                barrier.wait();
                let mut iter = 0usize;
                while !stop.load(Ordering::Acquire) || iter < 15 {
                    let target_sid = format!("seed-{:05}", (r_idx * 97 + iter * 13) % seeded_sessions_max);
                    let t0 = Instant::now();
                    let page = store
                        .read_items_page_json_bytes(&PageQuery {
                            session_id: target_sid,
                            epoch: "epoch".into(),
                            after_ordinal: None,
                            limit: 400,
                        })
                        .expect("window read");
                    lats.push(t0.elapsed().as_secs_f64() * 1000.0);
                    total_bytes += page.json_bytes.len();
                    iter += 1;
                    if iter >= 60 && stop.load(Ordering::Acquire) {
                        break;
                    }
                }
                (lats, total_bytes)
            }));
        }

        let mut bulk_lats = Vec::new();
        for h in writer_handles {
            bulk_lats.extend(h.join().map_err(|_| "writer thread panicked".to_string())?);
        }
        let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
        stop_aux.store(true, Ordering::Release);

        let urgent_lats = urgent_handle
            .join()
            .map_err(|_| "urgent thread panicked".to_string())?;
        let mut read_lats = Vec::new();
        let mut read_bytes = 0usize;
        for h in reader_handles {
            let (l, b) = h.join().map_err(|_| "reader thread panicked".to_string())?;
            read_lats.extend(l);
            read_bytes += b;
        }

        let after = store.writer().metrics();
        let reqs_delta = after.requests_committed - before.requests_committed;
        let steps_delta = after.steps_committed - before.steps_committed;
        let batches_delta = after.batches_committed - before.batches_committed;
        let busy_delta = after.sqlite_busy_errors - before.sqlite_busy_errors;
        let cp_delta = after.checkpoints_completed - before.checkpoints_completed;
        let avg_window_read_bytes = if read_lats.is_empty() {
            0
        } else {
            read_bytes / read_lats.len()
        };

        levels.push(JournalLevelReport {
            concurrent_writers: concurrency,
            elapsed_ms: round3(elapsed_ms),
            writes_per_sec: round3((reqs_delta as f64) / (elapsed_ms / 1000.0).max(0.001)),
            steps_per_sec: round3((steps_delta as f64) / (elapsed_ms / 1000.0).max(0.001)),
            bulk_write_latency: summarize_ms(&bulk_lats),
            urgent_probe_latency: summarize_ms(&urgent_lats),
            large_window_read_400_rows: summarize_ms(&read_lats),
            avg_window_read_bytes,
            batches_committed: batches_delta,
            requests_committed: reqs_delta,
            sqlite_busy_errors: busy_delta,
            checkpoints_completed: cp_delta,
            peak_rss_mib: peak_rss_mib(),
        });
    }

    let owned = Arc::try_unwrap(store).ok().expect("unique store ref");
    owned.close();
    // Explicitly drop temp dir immediately so ~1.5 GiB fixture is reclaimed before PTY bench.
    drop(tmp);

    Ok(JournalBenchReport {
        seeded_rows,
        seed_elapsed_ms: round3(seed_elapsed_ms),
        db_size_mib,
        levels,
    })
}

#[cfg(unix)]
fn run_pty_bridge_benchmark(megabytes: usize) -> Result<PtyBenchReport, String> {
    eprintln!("[bench:pty] running {megabytes} MiB pty-bridge-v1 Unix-socket coalescing + backpressure benchmark...");
    let total_bytes = megabytes * 1024 * 1024;
    let chunk_size = 4 * 1024usize;
    let tmp = TempDir::new().map_err(|e| e.to_string())?;
    let sock_path = tmp.path().join("pty-bridge-bench.sock");
    let listener = UnixListener::bind(&sock_path).map_err(|e| e.to_string())?;

    let producer = thread::spawn(move || -> io::Result<()> {
        let (stream, _) = listener.accept()?;
        let mut writer = io::BufWriter::with_capacity(64 * 1024, stream);
        let chunk = vec![b'X'; chunk_size];
        let mut sent = 0usize;
        while sent < total_bytes {
            let n = (total_bytes - sent).min(chunk_size);
            write_evt_data(&mut writer, 1, 4242, &chunk[..n])?;
            sent += n;
        }
        writer.flush()
    });

    let stream = UnixStream::connect(&sock_path).map_err(|e| e.to_string())?;
    let cfg = BackpressureConfig::default();
    let reader = CoalescedPtyReader::start(stream, cfg).map_err(|e| e.to_string())?;
    let ack = reader.ack_handle();

    let t0 = Instant::now();
    let mut received = 0usize;
    let mut flush_lat_ms = Vec::new();
    loop {
        match reader
            .receiver()
            .recv_timeout(Duration::from_secs(30))
            .map_err(|e| format!("pty recv error: {e}"))?
        {
            PtyStreamEvent::Data(chunk) => {
                received += chunk.bytes.len();
                flush_lat_ms.push(chunk.flush_latency_us as f64 / 1000.0);
                ack.ack(chunk.bytes.len());
            }
            PtyStreamEvent::Json(_) => {}
            PtyStreamEvent::Eof => break,
        }
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    producer
        .join()
        .map_err(|_| "producer panicked".to_string())?
        .map_err(|e| e.to_string())?;

    if received != total_bytes {
        return Err(format!("expected {total_bytes} bytes, received {received}"));
    }

    let stats = reader.stats();
    let raw_frames_read = stats.raw_frames_read.load(Ordering::Relaxed);
    let coalesced_frames_emitted = stats.coalesced_frames_emitted.load(Ordering::Relaxed);
    let high_watermark_pauses = stats.high_watermark_pauses.load(Ordering::Relaxed);
    let low_watermark_resumes = stats.low_watermark_resumes.load(Ordering::Relaxed);
    reader.shutdown();

    // Baseline comparison: JSON-array Vec<u8> encoding of the same 50 MiB stream (demonstrating
    // why `pty-bridge-v1` / `Channel<Response>` binary frames outperform JSON IPC).
    let json_chunk = vec![b'X'; chunk_size];
    let t_json = Instant::now();
    let mut json_encoded_bytes = 0usize;
    let mut remaining = total_bytes;
    while remaining > 0 {
        let n = remaining.min(chunk_size);
        let encoded = serde_json::to_vec(&json_chunk[..n]).map_err(|e| e.to_string())?;
        json_encoded_bytes += encoded.len();
        remaining -= n;
    }
    let _ = std::hint::black_box(json_encoded_bytes);
    let json_ms = t_json.elapsed().as_secs_f64() * 1000.0;

    let mib = (total_bytes as f64) / (1024.0 * 1024.0);
    let throughput = mib / (elapsed_ms / 1000.0).max(0.0001);
    let json_throughput = mib / (json_ms / 1000.0).max(0.0001);

    Ok(PtyBenchReport {
        total_bytes,
        raw_chunk_bytes: chunk_size,
        elapsed_ms: round3(elapsed_ms),
        throughput_mib_per_sec: round3(throughput),
        raw_frames_read,
        coalesced_frames_emitted,
        coalescing_ratio: round3(
            raw_frames_read as f64 / coalesced_frames_emitted.max(1) as f64,
        ),
        high_watermark_pauses,
        low_watermark_resumes,
        flush_latency: summarize_ms(&flush_lat_ms),
        json_vec_u8_baseline_ms: round3(json_ms),
        json_vec_u8_throughput_mib_per_sec: round3(json_throughput),
        speedup_vs_json_vec_u8: round3(json_ms / elapsed_ms.max(0.001)),
        peak_rss_mib: peak_rss_mib(),
    })
}

#[cfg(not(unix))]
fn run_pty_bridge_benchmark(_megabytes: usize) -> Result<PtyBenchReport, String> {
    Err("pty-bridge Unix socket benchmark requires a Unix host".into())
}

pub async fn run_benchmarks(cfg: BenchConfig) -> Result<FullBenchReport, String> {
    let cpu_cores = thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);

    let git = run_git_benchmark(cfg.worktrees).await?;
    let journal = run_journal_benchmark(cfg.journal_rows)?;
    let pty_bridge = run_pty_bridge_benchmark(cfg.pty_megabytes)?;

    let report = FullBenchReport {
        host: HostInfo {
            os: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            cpu_cores,
            rust_profile: if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            },
        },
        git,
        journal,
        pty_bridge,
        final_peak_rss_mib: peak_rss_mib(),
    };

    let json = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    if let Some(out_path) = &cfg.json_out {
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(out_path, &json).map_err(|e| e.to_string())?;
        eprintln!("[bench] wrote JSON report to {}", out_path.display());
    }
    println!("{json}");
    Ok(report)
}
