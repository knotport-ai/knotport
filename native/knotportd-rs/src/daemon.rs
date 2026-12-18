use crate::presence::{self, Presence};
use knotport_fs_watch::{
    WatchEngine, WatcherDeliveryOptions, WatcherSubscribeOptions, WatcherToHostMessage,
};
use knotport_git::{GitMode, GitService, GitServiceConfig, Priority, StatusOptions};
use knotport_journal::{JournalItemWrite, JournalStore, PageQuery, WriteCommand};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use tokio::sync::mpsc as tokio_mpsc;
use tokio::task::JoinSet;

/// Unified in-process Rust backend connecting `knotport-git`, `knotport-journal`, and
/// `knotport-fs-watch` (plus `pty-bridge-v1` via `pty_bridge::PtyBridgeClient`).
pub struct KnotportDaemon {
    pub git: GitService,
    pub journal: JournalStore,
    pub watcher: WatchEngine,
    watch_rx: mpsc::Receiver<WatcherToHostMessage>,
}

impl KnotportDaemon {
    pub fn start(db_path: &Path, reader_pool_size: u32) -> Result<Self, String> {
        let git = GitService::new(GitServiceConfig::default());
        let journal = JournalStore::open(db_path, reader_pool_size)
            .map_err(|err| format!("failed to open journal: {err}"))?;
        let (watcher, watch_rx) =
            WatchEngine::start().map_err(|err| format!("failed to start fs watcher: {err}"))?;
        Ok(Self {
            git,
            journal,
            watcher,
            watch_rx,
        })
    }

    pub fn try_drain_watch_events(&self) -> Vec<WatcherToHostMessage> {
        let mut out = Vec::new();
        while let Ok(msg) = self.watch_rx.try_recv() {
            out.push(msg);
        }
        out
    }

    pub fn shutdown(self) {
        self.watcher.shutdown();
        self.journal.close();
    }
}

const DEFAULT_MAX_OPEN_JOURNALS: usize = 8;
const MAX_IN_FLIGHT_REQUESTS: usize = 128;
const STDOUT_CHANNEL_CAPACITY: usize = 512;

fn max_open_journals_limit() -> usize {
    std::env::var("KNOTPORT_MAX_OPEN_JOURNALS")
        .ok()
        .and_then(|raw| raw.trim().parse::<usize>().ok())
        .map(|n| n.clamp(1, 64))
        .unwrap_or(DEFAULT_MAX_OPEN_JOURNALS)
}

struct ManagedWatchEngine {
    engine: WatchEngine,
    drain_thread: Option<std::thread::JoinHandle<()>>,
}

impl ManagedWatchEngine {
    fn start() -> Result<Self, String> {
        let (engine, watch_rx) =
            WatchEngine::start().map_err(|err| format!("failed to start fs watcher: {err}"))?;
        // Drain watcher messages continuously so the unbounded mpsc channel never accumulates
        // memory while subscriptions are active; exits automatically when WatchEngine drops.
        let drain_thread = std::thread::Builder::new()
            .name("knotportd-rs-watch-drain".into())
            .spawn(move || while watch_rx.recv().is_ok() {})
            .map_err(|err| format!("failed to spawn watch drain thread: {err}"))?;
        Ok(Self {
            engine,
            drain_thread: Some(drain_thread),
        })
    }

    fn shutdown(mut self) {
        self.engine.shutdown();
        if let Some(handle) = self.drain_thread.take() {
            let _ = handle.join();
        }
    }
}

struct JournalRegistryEntry {
    store: Arc<JournalStore>,
    last_used_seq: u64,
}

struct JournalRegistry {
    entries: HashMap<PathBuf, JournalRegistryEntry>,
    access_seq: u64,
}

struct StdioDaemonState {
    git: GitService,
    watcher: Mutex<Option<ManagedWatchEngine>>,
    default_db_path: Option<PathBuf>,
    journals: Mutex<JournalRegistry>,
    max_open_journals: usize,
    reader_pool_size: u32,
}

impl StdioDaemonState {
    fn start(default_db_path: Option<&Path>, reader_pool_size: u32) -> Result<Self, String> {
        let git = GitService::new(GitServiceConfig::default());
        let mut entries = HashMap::new();
        let mut access_seq = 0u64;
        let default_path = if let Some(path) = default_db_path {
            let store = JournalStore::open(path, reader_pool_size)
                .map_err(|err| format!("failed to open journal: {err}"))?;
            access_seq += 1;
            entries.insert(
                path.to_path_buf(),
                JournalRegistryEntry {
                    store: Arc::new(store),
                    last_used_seq: access_seq,
                },
            );
            Some(path.to_path_buf())
        } else {
            None
        };
        Ok(Self {
            git,
            watcher: Mutex::new(None),
            default_db_path: default_path,
            journals: Mutex::new(JournalRegistry {
                entries,
                access_seq,
            }),
            max_open_journals: max_open_journals_limit(),
            reader_pool_size,
        })
    }

    fn open_journal_count(&self) -> usize {
        self.journals
            .lock()
            .map(|guard| guard.entries.len())
            .unwrap_or(0)
    }

    fn resolve_journal(&self, db_path: Option<&str>) -> Result<Arc<JournalStore>, String> {
        let target_path = match db_path.filter(|s| !s.trim().is_empty()) {
            Some(raw) => PathBuf::from(raw),
            None => self.default_db_path.clone().ok_or_else(|| {
                "db_path is required when daemon started without --db".to_string()
            })?,
        };
        {
            let mut guard = self
                .journals
                .lock()
                .map_err(|_| "journal registry lock poisoned".to_string())?;
            let reg = &mut *guard;
            if let Some(existing) = reg.entries.get_mut(&target_path) {
                reg.access_seq = reg.access_seq.wrapping_add(1);
                existing.last_used_seq = reg.access_seq;
                return Ok(existing.store.clone());
            }
        }

        // Open outside the registry lock so slow SQLite open/migration on one DB never stalls
        // requests targeting already-open databases.
        let opened = JournalStore::open(&target_path, self.reader_pool_size)
            .map_err(|err| format!("failed to open journal: {err}"))?;
        let new_arc = Arc::new(opened);

        let mut evicted: Vec<Arc<JournalStore>> = Vec::new();
        let chosen = {
            let mut guard = self
                .journals
                .lock()
                .map_err(|_| "journal registry lock poisoned".to_string())?;
            let reg = &mut *guard;
            if let Some(existing) = reg.entries.get_mut(&target_path) {
                reg.access_seq = reg.access_seq.wrapping_add(1);
                existing.last_used_seq = reg.access_seq;
                evicted.push(new_arc);
                existing.store.clone()
            } else {
                reg.access_seq = reg.access_seq.wrapping_add(1);
                let seq = reg.access_seq;
                reg.entries.insert(
                    target_path.clone(),
                    JournalRegistryEntry {
                        store: new_arc.clone(),
                        last_used_seq: seq,
                    },
                );
                // Enforce LRU cap so switching/temp DBs never accumulate unbounded FDs and threads.
                while reg.entries.len() > self.max_open_journals {
                    let evict_key = reg
                        .entries
                        .iter()
                        .filter(|(k, _)| *k != &target_path)
                        .min_by_key(|(k, entry)| {
                            let is_default = self.default_db_path.as_ref() == Some(*k);
                            let in_use = Arc::strong_count(&entry.store) > 1;
                            (is_default, in_use, entry.last_used_seq)
                        })
                        .map(|(k, _)| k.clone());
                    let Some(key) = evict_key else {
                        break;
                    };
                    if let Some(removed) = reg.entries.remove(&key) {
                        evicted.push(removed.store);
                    }
                }
                new_arc
            }
        };

        // Close evicted stores outside the lock so their writer/checkpoint thread joins never
        // block concurrent registry lookups.
        for store in evicted {
            if let Ok(owned) = Arc::try_unwrap(store) {
                owned.close();
            }
        }
        Ok(chosen)
    }

    fn close_journal(&self, db_path: &str) -> Result<bool, String> {
        let key = PathBuf::from(db_path);
        let removed = {
            let mut guard = self
                .journals
                .lock()
                .map_err(|_| "journal registry lock poisoned".to_string())?;
            guard.entries.remove(&key)
        };
        if let Some(entry) = removed {
            if let Ok(owned) = Arc::try_unwrap(entry.store) {
                owned.close();
            }
            return Ok(true);
        }
        Ok(false)
    }

    fn watch_subscribe(&self, sub_id: u64, dir: String) -> Result<(), String> {
        let mut guard = self
            .watcher
            .lock()
            .map_err(|_| "watcher lock poisoned".to_string())?;
        if guard.is_none() {
            *guard = Some(ManagedWatchEngine::start()?);
        }
        let managed = guard.as_ref().expect("watcher initialized");
        managed
            .engine
            .subscribe(
                sub_id,
                dir,
                WatcherSubscribeOptions::workspace(),
                WatcherDeliveryOptions::default(),
            )
            .map_err(|err| err.to_string())
    }

    fn watch_unsubscribe(&self, sub_id: u64) -> Result<(), String> {
        let guard = self
            .watcher
            .lock()
            .map_err(|_| "watcher lock poisoned".to_string())?;
        let Some(managed) = guard.as_ref() else {
            return Ok(());
        };
        managed
            .engine
            .unsubscribe(sub_id)
            .map_err(|err| err.to_string())
    }

    fn shutdown(self) {
        if let Ok(mut guard) = self.watcher.lock() {
            if let Some(managed) = guard.take() {
                managed.shutdown();
            }
        }
        if let Ok(mut guard) = self.journals.lock() {
            for (_, entry) in guard.entries.drain() {
                if let Ok(owned) = Arc::try_unwrap(entry.store) {
                    owned.close();
                }
            }
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_one() -> i64 {
    1
}

fn default_workspace() -> String {
    "default".into()
}

#[derive(Debug, Deserialize)]
struct JournalWriteStepInput {
    item_id: String,
    ordinal: i64,
    #[serde(default = "default_one")]
    revision: i64,
    #[serde(default)]
    sequence: Option<i64>,
    #[serde(default)]
    sequence_index: i64,
    #[serde(default = "default_one")]
    owner_fence: i64,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    message_role: Option<String>,
    payload_json: String,
    #[serde(default)]
    wire_json: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum DaemonRequest {
    Health {
        id: u64,
    },
    GitStatus {
        id: u64,
        path: String,
        #[serde(default)]
        interactive: bool,
        #[serde(default)]
        cli_only: bool,
        #[serde(default = "default_true")]
        include_line_stats: bool,
        #[serde(default)]
        wsl_distro: Option<String>,
    },
    GitHead {
        id: u64,
        path: String,
        #[serde(default)]
        wsl_distro: Option<String>,
        #[serde(default)]
        cli_only: bool,
    },
    GitForEachRef {
        id: u64,
        path: String,
        #[serde(default)]
        prefix: Option<String>,
        #[serde(default)]
        wsl_distro: Option<String>,
        #[serde(default)]
        cli_only: bool,
    },
    GitCatFileBatch {
        id: u64,
        path: String,
        oids: Vec<String>,
        #[serde(default)]
        max_bytes: Option<u64>,
        #[serde(default)]
        wsl_distro: Option<String>,
        #[serde(default)]
        cli_only: bool,
    },
    GitRevListAheadBehind {
        id: u64,
        path: String,
        local_rev: String,
        upstream_rev: String,
        #[serde(default)]
        wsl_distro: Option<String>,
        #[serde(default)]
        cli_only: bool,
    },
    JournalWrite {
        id: u64,
        #[serde(default)]
        db_path: Option<String>,
        session_id: String,
        #[serde(default = "default_workspace")]
        workspace_id: String,
        epoch: String,
        item_id: String,
        ordinal: i64,
        #[serde(default = "default_one")]
        revision: i64,
        #[serde(default)]
        sequence: Option<i64>,
        #[serde(default)]
        sequence_index: i64,
        #[serde(default = "default_one")]
        owner_fence: i64,
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        message_role: Option<String>,
        payload_json: String,
        #[serde(default)]
        wire_json: Option<String>,
        #[serde(default)]
        urgent: bool,
        #[serde(default)]
        saved_at: i64,
    },
    JournalWriteBatch {
        id: u64,
        #[serde(default)]
        db_path: Option<String>,
        session_id: String,
        #[serde(default = "default_workspace")]
        workspace_id: String,
        epoch: String,
        #[serde(default)]
        urgent: bool,
        #[serde(default)]
        saved_at: i64,
        steps: Vec<JournalWriteStepInput>,
    },
    JournalReadPage {
        id: u64,
        #[serde(default)]
        db_path: Option<String>,
        session_id: String,
        epoch: String,
        after_ordinal: Option<i64>,
        limit: usize,
    },
    JournalPromote {
        id: u64,
        #[serde(default)]
        db_path: Option<String>,
        session_id: String,
    },
    JournalClose {
        id: u64,
        db_path: String,
    },
    WatchSubscribe {
        id: u64,
        sub_id: u64,
        dir: String,
    },
    WatchUnsubscribe {
        id: u64,
        sub_id: u64,
    },
}

#[derive(Debug, Serialize)]
struct DaemonResponse {
    id: u64,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn mode_override_from_flag(cli_only: bool) -> Option<GitMode> {
    if cli_only {
        Some(GitMode::CliOnly)
    } else {
        None
    }
}

async fn handle_request(state: Arc<StdioDaemonState>, req: DaemonRequest) -> DaemonResponse {
    match req {
        DaemonRequest::Health { id } => DaemonResponse {
            id,
            ok: true,
            result: Some(json!({
                "service": "knotportd-rs",
                "version": env!("CARGO_PKG_VERSION"),
                "rustGitEnabled": knotport_git::is_rust_git_enabled(),
                "gitConcurrency": state.git.scheduler().max_concurrency(),
                "openJournals": state.open_journal_count(),
                "maxOpenJournals": state.max_open_journals,
                "presence": { "version": 1, "observe": true, "wake": false },
            })),
            error: None,
        },
        DaemonRequest::GitStatus {
            id,
            path,
            interactive,
            cli_only,
            include_line_stats,
            wsl_distro,
        } => {
            let priority = if interactive {
                Priority::Interactive
            } else {
                Priority::Background
            };
            let opts = StatusOptions {
                include_line_stats,
                wsl_distro,
                mode_override: mode_override_from_flag(cli_only),
            };
            match state.git.status_with_numstat(&path, opts, priority).await {
                Ok(snap) => DaemonResponse {
                    id,
                    ok: true,
                    result: serde_json::to_value(snap).ok(),
                    error: None,
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err.to_string()),
                },
            }
        }
        DaemonRequest::GitHead {
            id,
            path,
            wsl_distro,
            cli_only,
        } => match state
            .git
            .head_and_branch(
                &path,
                Priority::Interactive,
                wsl_distro.as_deref(),
                mode_override_from_flag(cli_only),
            )
            .await
        {
            Ok(info) => DaemonResponse {
                id,
                ok: true,
                result: serde_json::to_value(info).ok(),
                error: None,
            },
            Err(err) => DaemonResponse {
                id,
                ok: false,
                result: None,
                error: Some(err.to_string()),
            },
        },
        DaemonRequest::GitForEachRef {
            id,
            path,
            prefix,
            wsl_distro,
            cli_only,
        } => match state
            .git
            .for_each_ref(
                &path,
                prefix,
                Priority::Interactive,
                wsl_distro.as_deref(),
                mode_override_from_flag(cli_only),
            )
            .await
        {
            Ok(list) => DaemonResponse {
                id,
                ok: true,
                result: serde_json::to_value(list).ok(),
                error: None,
            },
            Err(err) => DaemonResponse {
                id,
                ok: false,
                result: None,
                error: Some(err.to_string()),
            },
        },
        DaemonRequest::GitCatFileBatch {
            id,
            path,
            oids,
            max_bytes,
            wsl_distro,
            cli_only,
        } => match state
            .git
            .cat_file_batch_with_limit(
                &path,
                oids,
                max_bytes,
                Priority::Interactive,
                wsl_distro.as_deref(),
                mode_override_from_flag(cli_only),
            )
            .await
        {
            Ok(batch) => {
                let blobs: Vec<Value> = batch
                    .blobs
                    .into_iter()
                    .map(|blob| {
                        let too_large =
                            max_bytes.is_some_and(|cap| blob.size.is_some_and(|sz| sz > cap));
                        let content_base64 = if too_large {
                            None
                        } else {
                            blob.content.as_deref().map(encode_base64)
                        };
                        json!({
                            "oid": blob.oid,
                            "found": blob.found,
                            "objectKind": blob.object_kind,
                            "size": blob.size,
                            "tooLarge": too_large,
                            "contentBase64": content_base64,
                        })
                    })
                    .collect();
                DaemonResponse {
                    id,
                    ok: true,
                    result: Some(json!({
                        "blobs": blobs,
                        "engine": batch.engine,
                    })),
                    error: None,
                }
            }
            Err(err) => DaemonResponse {
                id,
                ok: false,
                result: None,
                error: Some(err.to_string()),
            },
        },
        DaemonRequest::GitRevListAheadBehind {
            id,
            path,
            local_rev,
            upstream_rev,
            wsl_distro,
            cli_only,
        } => match state
            .git
            .rev_list_ahead_behind(
                &path,
                local_rev,
                upstream_rev,
                Priority::Interactive,
                wsl_distro.as_deref(),
                mode_override_from_flag(cli_only),
            )
            .await
        {
            Ok(ab) => DaemonResponse {
                id,
                ok: true,
                result: serde_json::to_value(ab).ok(),
                error: None,
            },
            Err(err) => DaemonResponse {
                id,
                ok: false,
                result: None,
                error: Some(err.to_string()),
            },
        },
        DaemonRequest::JournalWrite {
            id,
            db_path,
            session_id,
            workspace_id,
            epoch,
            item_id,
            ordinal,
            revision,
            sequence,
            sequence_index,
            owner_fence,
            kind,
            message_role,
            payload_json,
            wire_json,
            urgent,
            saved_at,
        } => {
            let cmd = WriteCommand {
                session_id,
                workspace_id,
                epoch,
                urgent,
                saved_at,
                steps: vec![JournalItemWrite {
                    item_id,
                    ordinal,
                    revision,
                    sequence: sequence.unwrap_or(ordinal + 1),
                    sequence_index,
                    owner_fence,
                    kind: kind.or_else(|| Some("message".into())),
                    message_role: message_role.or_else(|| Some("assistant".into())),
                    payload_json,
                    wire_json,
                }],
            };
            let state_clone = state.clone();
            let res = tokio::task::spawn_blocking(move || {
                let store = state_clone.resolve_journal(db_path.as_deref())?;
                store.write(cmd).map_err(|err| err.to_string())
            })
            .await;
            match res {
                Ok(Ok(receipt)) => DaemonResponse {
                    id,
                    ok: true,
                    result: Some(json!({
                        "requestId": receipt.request_id,
                        "stepsWritten": receipt.steps_written,
                        "batchSize": receipt.batch_size,
                    })),
                    error: None,
                },
                Ok(Err(err)) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err),
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err.to_string()),
                },
            }
        }
        DaemonRequest::JournalWriteBatch {
            id,
            db_path,
            session_id,
            workspace_id,
            epoch,
            urgent,
            saved_at,
            steps,
        } => {
            let mapped_steps: Vec<JournalItemWrite> = steps
                .into_iter()
                .map(|step| JournalItemWrite {
                    item_id: step.item_id,
                    ordinal: step.ordinal,
                    revision: step.revision,
                    sequence: step.sequence.unwrap_or(step.ordinal + 1),
                    sequence_index: step.sequence_index,
                    owner_fence: step.owner_fence,
                    kind: step.kind,
                    message_role: step.message_role,
                    payload_json: step.payload_json,
                    wire_json: step.wire_json,
                })
                .collect();
            let cmd = WriteCommand {
                session_id,
                workspace_id,
                epoch,
                urgent,
                saved_at,
                steps: mapped_steps,
            };
            let state_clone = state.clone();
            let res = tokio::task::spawn_blocking(move || {
                let store = state_clone.resolve_journal(db_path.as_deref())?;
                store.write(cmd).map_err(|err| err.to_string())
            })
            .await;
            match res {
                Ok(Ok(receipt)) => DaemonResponse {
                    id,
                    ok: true,
                    result: Some(json!({
                        "requestId": receipt.request_id,
                        "stepsWritten": receipt.steps_written,
                        "batchSize": receipt.batch_size,
                    })),
                    error: None,
                },
                Ok(Err(err)) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err),
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err.to_string()),
                },
            }
        }
        DaemonRequest::JournalReadPage {
            id,
            db_path,
            session_id,
            epoch,
            after_ordinal,
            limit,
        } => {
            let state_clone = state.clone();
            let res = tokio::task::spawn_blocking(move || {
                let store = state_clone.resolve_journal(db_path.as_deref())?;
                store
                    .read_items_page_json_bytes(&PageQuery {
                        session_id,
                        epoch,
                        after_ordinal,
                        limit,
                    })
                    .map_err(|err| err.to_string())
            })
            .await;
            match res {
                Ok(Ok(page)) => DaemonResponse {
                    id,
                    ok: true,
                    result: serde_json::from_slice(&page.json_bytes).ok(),
                    error: None,
                },
                Ok(Err(err)) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err),
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err.to_string()),
                },
            }
        }
        DaemonRequest::JournalPromote {
            id,
            db_path,
            session_id,
        } => {
            let state_clone = state.clone();
            let res = tokio::task::spawn_blocking(move || {
                let store = state_clone.resolve_journal(db_path.as_deref())?;
                Ok::<usize, String>(store.promote_session(&session_id))
            })
            .await;
            match res {
                Ok(Ok(promoted)) => DaemonResponse {
                    id,
                    ok: true,
                    result: Some(json!({ "promoted": promoted })),
                    error: None,
                },
                Ok(Err(err)) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err),
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err.to_string()),
                },
            }
        }
        DaemonRequest::JournalClose { id, db_path } => {
            let state_clone = state.clone();
            let res =
                tokio::task::spawn_blocking(move || state_clone.close_journal(&db_path)).await;
            match res {
                Ok(Ok(closed)) => DaemonResponse {
                    id,
                    ok: true,
                    result: Some(json!({ "closed": closed })),
                    error: None,
                },
                Ok(Err(err)) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err),
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err.to_string()),
                },
            }
        }
        DaemonRequest::WatchSubscribe { id, sub_id, dir } => {
            match state.watch_subscribe(sub_id, dir) {
                Ok(()) => DaemonResponse {
                    id,
                    ok: true,
                    result: Some(json!({ "subId": sub_id })),
                    error: None,
                },
                Err(err) => DaemonResponse {
                    id,
                    ok: false,
                    result: None,
                    error: Some(err),
                },
            }
        }
        DaemonRequest::WatchUnsubscribe { id, sub_id } => match state.watch_unsubscribe(sub_id) {
            Ok(()) => DaemonResponse {
                id,
                ok: true,
                result: Some(json!({ "subId": sub_id })),
                error: None,
            },
            Err(err) => DaemonResponse {
                id,
                ok: false,
                result: None,
                error: Some(err),
            },
        },
    }
}

/// Runs a lightweight concurrent NDJSON stdio server loop over `knotport-git`, `knotport-journal`,
/// and `knotport-fs-watch`.
pub async fn run_stdio_daemon(default_db_path: Option<&Path>) -> Result<(), String> {
    let state = Arc::new(StdioDaemonState::start(default_db_path, 8)?);
    let (line_tx, mut line_rx) = tokio_mpsc::channel::<String>(256);
    let (out_tx, mut out_rx) = tokio_mpsc::channel::<String>(STDOUT_CHANNEL_CAPACITY);

    // Dedicated OS thread for blocking stdin line reads so tokio worker threads stay free.
    let reader_handle = std::thread::Builder::new()
        .name("knotportd-rs-stdin".into())
        .spawn(move || {
            let stdin = io::stdin();
            for line in stdin.lock().lines() {
                let Ok(mut line) = line else { break };
                if line.len() > presence::REQUEST_LIMIT {
                    if let Some(id) = presence_request_id(&line) {
                        line = json!({"op": "presence-oversized", "id": id}).to_string();
                    }
                }
                if line_tx.blocking_send(line).is_err() {
                    break;
                }
            }
        })
        .map_err(|err| format!("failed to spawn stdin reader: {err}"))?;

    // Single serialized writer task for stdout NDJSON framing.
    let writer_task = tokio::task::spawn_blocking(move || {
        let stdout = io::stdout();
        let mut out = io::BufWriter::new(stdout.lock());
        while let Some(frame) = out_rx.blocking_recv() {
            if writeln!(out, "{frame}").is_err() || out.flush().is_err() {
                break;
            }
        }
    });

    let mut in_flight = JoinSet::new();
    let mut presence = Presence::start();
    loop {
        presence
            .publish(|frame| out_tx.capacity() > 16 && out_tx.try_send(frame.to_string()).is_ok());
        // Continuously reap completed task handles so JoinSet never grows monotonically.
        while in_flight.try_join_next().is_some() {}
        while in_flight.len() >= MAX_IN_FLIGHT_REQUESTS {
            if in_flight.join_next().await.is_none() {
                break;
            }
        }
        let wake = presence.next_wake();
        let next_line = tokio::select! {
            maybe_line = line_rx.recv() => maybe_line,
            Some(_) = in_flight.join_next(), if !in_flight.is_empty() => continue,
            () = tokio::time::sleep(wake.unwrap_or_default()), if wake.is_some() => continue,
        };
        let Some(line) = next_line else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(reply) = dispatch_presence(&mut presence, trimmed) {
            if out_tx.send(reply.to_string()).await.is_err() {
                break;
            }
            continue;
        }
        let req: DaemonRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(err) => {
                let _ = out_tx
                    .send(
                        json!({ "ok": false, "error": format!("invalid request: {err}") })
                            .to_string(),
                    )
                    .await;
                continue;
            }
        };
        let state_clone = state.clone();
        let tx_clone = out_tx.clone();
        in_flight.spawn(async move {
            let resp = handle_request(state_clone, req).await;
            let serialized = serde_json::to_string(&resp).unwrap_or_else(|_| "{}".into());
            let _ = tx_clone.send(serialized).await;
        });
    }

    while in_flight.join_next().await.is_some() {}
    drop(out_tx);
    let _ = writer_task.await;
    let _ = reader_handle.join();

    if let Ok(owned) = Arc::try_unwrap(state) {
        owned.shutdown();
    }
    Ok(())
}

fn dispatch_presence(presence: &mut Presence, line: &str) -> Option<Value> {
    let id = presence_request_id(line)?;
    if line.len() <= presence::REQUEST_LIMIT {
        if let Ok(request) = serde_json::from_str(line) {
            return Some(presence.handle(request));
        }
    }
    Some(json!({"id": id, "ok": false, "error": "invalid_input", "errorCode": "invalid_input"}))
}

fn presence_request_id(line: &str) -> Option<u64> {
    if !line.contains("\"presence-") {
        return None;
    }
    #[derive(Deserialize)]
    struct Routing {
        op: String,
        id: u64,
    }
    let route: Routing = serde_json::from_str(line).ok()?;
    route.op.starts_with("presence-").then_some(route.id)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut chunks = input.chunks_exact(3);
    for chunk in &mut chunks {
        let n = ((chunk[0] as u32) << 16) | ((chunk[1] as u32) << 8) | (chunk[2] as u32);
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        out.push(TABLE[(n & 0x3f) as usize] as char);
    }
    let rem = chunks.remainder();
    match rem.len() {
        1 => {
            let n = (rem[0] as u32) << 16;
            out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
            out.push('=');
            out.push('=');
        }
        2 => {
            let n = ((rem[0] as u32) << 16) | ((rem[1] as u32) << 8);
            out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

#[cfg(test)]
mod tests {
    use super::encode_base64;

    #[test]
    fn encodes_rfc4648_base64_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foob"), "Zm9vYg==");
        assert_eq!(encode_base64(b"fooba"), "Zm9vYmE=");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(encode_base64(&[0x00, 0xff, 0x10]), "AP8Q");
    }
}
