pub mod cli;
pub mod fallback;
pub mod gix_engine;
pub mod scheduler;
pub mod types;

pub use fallback::{
    detect_cli_fallback_reason, is_rust_git_enabled, resolve_git_dirs, ResolvedGitDirs,
    RUST_GIT_ENV_VAR,
};
pub use scheduler::{GitScheduler, Priority, SchedulerConfig};
pub use types::{
    AheadBehind, BlobBatchResult, BlobReadResult, ExecutionEngine, FallbackReason, FileStatus,
    GitError, GitMode, HeadInfo, RefEntry, RefListResult, StagingArea, StatusEntry, StatusOptions,
    StatusSnapshot, UpstreamStatus,
};

use std::path::{Path, PathBuf};
use std::process::Output;

#[derive(Debug, Clone)]
pub struct GitServiceConfig {
    pub mode: GitMode,
    pub scheduler: SchedulerConfig,
}

impl Default for GitServiceConfig {
    fn default() -> Self {
        Self {
            mode: GitMode::Auto,
            scheduler: SchedulerConfig::default(),
        }
    }
}

/// High-performance Git read backend combining `gix` read-only hot paths, automatic `git` CLI
/// fallback, `KNOTPORT_RUST_GIT` feature flag, and a fair priority `tokio` scheduler with
/// per-repo stall quarantine.
#[derive(Clone)]
pub struct GitService {
    mode: GitMode,
    scheduler: GitScheduler,
}

impl Default for GitService {
    fn default() -> Self {
        Self::new(GitServiceConfig::default())
    }
}

impl GitService {
    pub fn new(config: GitServiceConfig) -> Self {
        Self {
            mode: config.mode,
            scheduler: GitScheduler::new(config.scheduler),
        }
    }

    pub fn scheduler(&self) -> &GitScheduler {
        &self.scheduler
    }

    pub fn mode(&self) -> GitMode {
        self.mode
    }

    /// Reads HEAD OID, branch name, detached/unborn state, and configured upstream.
    pub async fn head_and_branch(
        &self,
        worktree_path: impl AsRef<Path>,
        priority: Priority,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<HeadInfo, GitError> {
        let path = worktree_path.as_ref().to_path_buf();
        let repo_key = path.to_string_lossy().into_owned();
        let effective = fallback::effective_mode(self.mode, mode_override);
        let wsl = wsl_distro.map(str::to_string);

        self.scheduler
            .run_blocking(&repo_key, priority, move || {
                head_and_branch_sync(&path, wsl.as_deref(), effective)
            })
            .await
    }

    /// Synchronous read of HEAD and branch metadata (used in rayon batch scans / tests).
    pub fn head_and_branch_sync(
        &self,
        worktree_path: &Path,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<HeadInfo, GitError> {
        let effective = fallback::effective_mode(self.mode, mode_override);
        head_and_branch_sync(worktree_path, wsl_distro, effective)
    }

    /// Lists refs (equivalent to `git for-each-ref`).
    pub async fn for_each_ref(
        &self,
        worktree_path: impl AsRef<Path>,
        prefix: Option<String>,
        priority: Priority,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<RefListResult, GitError> {
        let path = worktree_path.as_ref().to_path_buf();
        let repo_key = path.to_string_lossy().into_owned();
        let effective = fallback::effective_mode(self.mode, mode_override);
        let wsl = wsl_distro.map(str::to_string);

        self.scheduler
            .run_blocking(&repo_key, priority, move || {
                for_each_ref_sync(&path, prefix.as_deref(), wsl.as_deref(), effective)
            })
            .await
    }

    pub fn for_each_ref_sync(
        &self,
        worktree_path: &Path,
        prefix: Option<&str>,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<RefListResult, GitError> {
        let effective = fallback::effective_mode(self.mode, mode_override);
        for_each_ref_sync(worktree_path, prefix, wsl_distro, effective)
    }

    /// Reads multiple Git blobs/objects in one batch (replaces `git cat-file --batch`).
    pub async fn cat_file_batch(
        &self,
        worktree_path: impl AsRef<Path>,
        oids: Vec<String>,
        priority: Priority,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<BlobBatchResult, GitError> {
        self.cat_file_batch_with_limit(worktree_path, oids, None, priority, wsl_distro, mode_override)
            .await
    }

    /// Reads multiple Git blobs/objects in one batch, skipping content allocation for blobs larger
    /// than `max_bytes` via `gix` header inspection.
    pub async fn cat_file_batch_with_limit(
        &self,
        worktree_path: impl AsRef<Path>,
        oids: Vec<String>,
        max_bytes: Option<u64>,
        priority: Priority,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<BlobBatchResult, GitError> {
        let path = worktree_path.as_ref().to_path_buf();
        let repo_key = path.to_string_lossy().into_owned();
        let effective = fallback::effective_mode(self.mode, mode_override);
        let wsl = wsl_distro.map(str::to_string);

        self.scheduler
            .run_blocking(&repo_key, priority, move || {
                cat_file_batch_sync_with_limit(&path, &oids, max_bytes, wsl.as_deref(), effective)
            })
            .await
    }

    pub fn cat_file_batch_sync(
        &self,
        worktree_path: &Path,
        oids: &[String],
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<BlobBatchResult, GitError> {
        let effective = fallback::effective_mode(self.mode, mode_override);
        cat_file_batch_sync_with_limit(worktree_path, oids, None, wsl_distro, effective)
    }

    /// Computes ahead/behind commit counts (replaces `git rev-list --left-right --count`).
    pub async fn rev_list_ahead_behind(
        &self,
        worktree_path: impl AsRef<Path>,
        local_rev: impl Into<String>,
        upstream_rev: impl Into<String>,
        priority: Priority,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<AheadBehind, GitError> {
        let path = worktree_path.as_ref().to_path_buf();
        let repo_key = path.to_string_lossy().into_owned();
        let local = local_rev.into();
        let upstream = upstream_rev.into();
        let effective = fallback::effective_mode(self.mode, mode_override);
        let wsl = wsl_distro.map(str::to_string);

        self.scheduler
            .run_blocking(&repo_key, priority, move || {
                rev_list_ahead_behind_sync(&path, &local, &upstream, wsl.as_deref(), effective)
            })
            .await
    }

    pub fn rev_list_ahead_behind_sync(
        &self,
        worktree_path: &Path,
        local_rev: &str,
        upstream_rev: &str,
        wsl_distro: Option<&str>,
        mode_override: Option<GitMode>,
    ) -> Result<AheadBehind, GitError> {
        let effective = fallback::effective_mode(self.mode, mode_override);
        rev_list_ahead_behind_sync(worktree_path, local_rev, upstream_rev, wsl_distro, effective)
    }

    /// Reads full worktree status + line-level numstat (replaces porcelain v2 + 2x diff --numstat).
    pub async fn status_with_numstat(
        &self,
        worktree_path: impl AsRef<Path>,
        options: StatusOptions,
        priority: Priority,
    ) -> Result<StatusSnapshot, GitError> {
        let path = worktree_path.as_ref().to_path_buf();
        let repo_key = path.to_string_lossy().into_owned();
        let effective = fallback::effective_mode(self.mode, options.mode_override);

        self.scheduler
            .run_blocking(&repo_key, priority, move || {
                status_with_numstat_sync(&path, &options, effective)
            })
            .await
    }

    pub fn status_with_numstat_sync(
        &self,
        worktree_path: &Path,
        options: &StatusOptions,
    ) -> Result<StatusSnapshot, GitError> {
        let effective = fallback::effective_mode(self.mode, options.mode_override);
        status_with_numstat_sync(worktree_path, options, effective)
    }

    /// Runs any write or network Git command strictly through system `git` CLI (never `gix`).
    pub async fn run_write_or_network(
        &self,
        worktree_path: impl AsRef<Path>,
        args: Vec<String>,
        priority: Priority,
    ) -> Result<Output, GitError> {
        let path: PathBuf = worktree_path.as_ref().to_path_buf();
        let repo_key = path.to_string_lossy().into_owned();
        self.scheduler
            .run_blocking(&repo_key, priority, move || {
                let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
                cli::run_git_write_or_network(&path, &arg_refs)
            })
            .await
    }
}

fn head_and_branch_sync(
    worktree_path: &Path,
    wsl_distro: Option<&str>,
    mode: GitMode,
) -> Result<HeadInfo, GitError> {
    if let Some(reason) = fallback::detect_cli_fallback_reason(worktree_path, wsl_distro, mode) {
        return cli::cli_head_and_branch(worktree_path, reason);
    }
    match gix_engine::gix_head_and_branch(worktree_path) {
        Ok(info) => Ok(info),
        Err(err) => cli::cli_head_and_branch(
            worktree_path,
            FallbackReason::GixUnsupported(err.to_string()),
        ),
    }
}

fn for_each_ref_sync(
    worktree_path: &Path,
    prefix: Option<&str>,
    wsl_distro: Option<&str>,
    mode: GitMode,
) -> Result<RefListResult, GitError> {
    if let Some(reason) = fallback::detect_cli_fallback_reason(worktree_path, wsl_distro, mode) {
        return cli::cli_for_each_ref(worktree_path, prefix, reason);
    }
    match gix_engine::gix_for_each_ref(worktree_path, prefix) {
        Ok(res) => Ok(res),
        Err(err) => cli::cli_for_each_ref(
            worktree_path,
            prefix,
            FallbackReason::GixUnsupported(err.to_string()),
        ),
    }
}

fn cat_file_batch_sync_with_limit(
    worktree_path: &Path,
    oids: &[String],
    max_bytes: Option<u64>,
    wsl_distro: Option<&str>,
    mode: GitMode,
) -> Result<BlobBatchResult, GitError> {
    if let Some(reason) = fallback::detect_cli_fallback_reason(worktree_path, wsl_distro, mode) {
        return cli::cli_cat_file_batch(worktree_path, oids, reason);
    }
    match gix_engine::gix_cat_file_batch_with_limit(worktree_path, oids, max_bytes) {
        Ok(res) => Ok(res),
        Err(err) => cli::cli_cat_file_batch(
            worktree_path,
            oids,
            FallbackReason::GixUnsupported(err.to_string()),
        ),
    }
}

fn rev_list_ahead_behind_sync(
    worktree_path: &Path,
    local_rev: &str,
    upstream_rev: &str,
    wsl_distro: Option<&str>,
    mode: GitMode,
) -> Result<AheadBehind, GitError> {
    if let Some(reason) = fallback::detect_cli_fallback_reason(worktree_path, wsl_distro, mode) {
        return cli::cli_rev_list_ahead_behind(worktree_path, local_rev, upstream_rev, reason);
    }
    match gix_engine::gix_rev_list_ahead_behind(worktree_path, local_rev, upstream_rev) {
        Ok(res) => Ok(res),
        Err(err) => cli::cli_rev_list_ahead_behind(
            worktree_path,
            local_rev,
            upstream_rev,
            FallbackReason::GixUnsupported(err.to_string()),
        ),
    }
}

fn status_with_numstat_sync(
    worktree_path: &Path,
    options: &StatusOptions,
    mode: GitMode,
) -> Result<StatusSnapshot, GitError> {
    if let Some(reason) =
        fallback::detect_cli_fallback_reason(worktree_path, options.wsl_distro.as_deref(), mode)
    {
        return cli::cli_status_with_numstat(worktree_path, options, reason);
    }
    match gix_engine::gix_status_with_numstat(worktree_path, options) {
        Ok(res) => Ok(res),
        Err(err) => cli::cli_status_with_numstat(
            worktree_path,
            options,
            FallbackReason::GixUnsupported(err.to_string()),
        ),
    }
}
