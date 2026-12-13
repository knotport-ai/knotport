use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum GitError {
    #[error("git repository quarantined due to prior stall: {repo} ({remaining_ms}ms remaining)")]
    Quarantined { repo: String, remaining_ms: u64 },
    #[error("git command failed (exit {code:?}): {stderr}")]
    CliFailed { code: Option<i32>, stderr: String },
    #[error("git operation timed out after {timeout_ms}ms")]
    TimedOut { timeout_ms: u64 },
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("git error: {0}")]
    Other(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitMode {
    /// Use `gix` for read-only hot paths with automatic `git` CLI fallback.
    Auto,
    /// Force system `git` CLI for all operations (`KNOTPORT_RUST_GIT=0`).
    CliOnly,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FallbackReason {
    FeatureFlagDisabled,
    WslPath,
    SubmodulesPresent,
    SparseCheckoutEnabled,
    TextconvOrFilterConfigured,
    WriteOrNetworkOperation,
    GixUnsupported(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExecutionEngine {
    Gix,
    GitCli { reason: FallbackReason },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadInfo {
    pub head_oid: Option<String>,
    pub branch: Option<String>,
    pub is_detached: bool,
    pub is_unborn: bool,
    pub upstream_name: Option<String>,
    pub upstream_oid: Option<String>,
    pub engine: ExecutionEngine,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeadParityView<'a> {
    pub head_oid: Option<&'a str>,
    pub branch: Option<&'a str>,
    pub is_detached: bool,
    pub is_unborn: bool,
    pub upstream_name: Option<&'a str>,
    pub upstream_oid: Option<&'a str>,
}

impl HeadInfo {
    pub fn parity_key(&self) -> HeadParityView<'_> {
        HeadParityView {
            head_oid: self.head_oid.as_deref(),
            branch: self.branch.as_deref(),
            is_detached: self.is_detached,
            is_unborn: self.is_unborn,
            upstream_name: self.upstream_name.as_deref(),
            upstream_oid: self.upstream_oid.as_deref(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefEntry {
    pub full_name: String,
    pub short_name: String,
    pub target_oid: Option<String>,
    pub is_symbolic: bool,
    pub symbolic_target: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefListResult {
    pub refs: Vec<RefEntry>,
    pub engine: ExecutionEngine,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlobReadResult {
    pub oid: String,
    pub found: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub object_kind: Option<String>,
    pub size: Option<u64>,
    pub content: Option<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlobBatchResult {
    pub blobs: Vec<BlobReadResult>,
    pub engine: ExecutionEngine,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AheadBehind {
    pub ahead: usize,
    pub behind: usize,
    pub engine: ExecutionEngine,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileStatus {
    Modified,
    Added,
    Deleted,
    Renamed,
    Copied,
    Untracked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StagingArea {
    Staged,
    Unstaged,
    Untracked,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEntry {
    pub path: String,
    pub status: FileStatus,
    pub area: StagingArea,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub removed: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpstreamStatus {
    pub has_upstream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream_name: Option<String>,
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusSnapshot {
    pub head: Option<String>,
    pub branch: Option<String>,
    pub upstream: UpstreamStatus,
    pub entries: Vec<StatusEntry>,
    pub engine: ExecutionEngine,
}

impl StatusSnapshot {
    /// Canonical tuple excluding execution engine for exact field-by-field parity comparisons.
    pub fn normalized_for_parity(&self) -> (Option<&str>, Option<&str>, &UpstreamStatus, Vec<StatusEntry>) {
        let mut sorted = self.entries.clone();
        sorted.sort();
        (
            self.head.as_deref(),
            self.branch.as_deref(),
            &self.upstream,
            sorted,
        )
    }
}

#[derive(Debug, Clone)]
pub struct StatusOptions {
    pub include_line_stats: bool,
    pub wsl_distro: Option<String>,
    /// Override global `KNOTPORT_RUST_GIT` mode for a single request.
    pub mode_override: Option<GitMode>,
}

impl Default for StatusOptions {
    fn default() -> Self {
        Self {
            include_line_stats: true,
            wsl_distro: None,
            mode_override: None,
        }
    }
}
