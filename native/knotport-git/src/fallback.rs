use crate::types::{FallbackReason, GitMode};
use std::fs;
use std::path::{Path, PathBuf};

pub const RUST_GIT_ENV_VAR: &str = "KNOTPORT_RUST_GIT";

/// Returns whether the Rust `gix` read-only hot path is enabled via `KNOTPORT_RUST_GIT`.
/// Enabled by default unless explicitly set to `0`, `false`, `off`, or `no`.
pub fn is_rust_git_enabled() -> bool {
    match std::env::var(RUST_GIT_ENV_VAR) {
        Ok(raw) => !matches!(
            raw.trim().to_ascii_lowercase().as_str(),
            "0" | "false" | "off" | "no"
        ),
        Err(_) => true,
    }
}

pub fn effective_mode(configured: GitMode, override_mode: Option<GitMode>) -> GitMode {
    if let Some(m) = override_mode {
        return m;
    }
    match configured {
        GitMode::CliOnly => GitMode::CliOnly,
        GitMode::Auto => {
            if is_rust_git_enabled() {
                GitMode::Auto
            } else {
                GitMode::CliOnly
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct ResolvedGitDirs {
    pub worktree_root: PathBuf,
    pub git_dir: PathBuf,
    pub common_dir: PathBuf,
    pub is_linked_worktree: bool,
}

/// Resolves `.git` directory or linked-worktree `.git` file (`gitdir:` + `commondir`) without
/// invoking external git processes.
pub fn resolve_git_dirs(worktree_path: &Path) -> Option<ResolvedGitDirs> {
    let mut current = worktree_path.to_path_buf();
    loop {
        let dot_git = current.join(".git");
        if let Ok(meta) = fs::symlink_metadata(&dot_git) {
            if meta.is_dir() {
                return Some(ResolvedGitDirs {
                    worktree_root: current,
                    git_dir: dot_git.clone(),
                    common_dir: dot_git,
                    is_linked_worktree: false,
                });
            }
            if meta.is_file() {
                let raw = fs::read_to_string(&dot_git).ok()?;
                let gitdir_line = raw
                    .lines()
                    .find_map(|line| line.trim().strip_prefix("gitdir:"))?
                    .trim();
                let raw_git_dir = PathBuf::from(gitdir_line);
                let git_dir = if raw_git_dir.is_absolute() {
                    raw_git_dir
                } else {
                    current.join(raw_git_dir)
                };
                let common_dir = fs::read_to_string(git_dir.join("commondir"))
                    .ok()
                    .map(|rel| {
                        let p = PathBuf::from(rel.trim());
                        if p.is_absolute() {
                            p
                        } else {
                            git_dir.join(p)
                        }
                    })
                    .unwrap_or_else(|| git_dir.clone());
                return Some(ResolvedGitDirs {
                    worktree_root: current,
                    git_dir,
                    common_dir,
                    is_linked_worktree: true,
                });
            }
        }
        if !current.pop() {
            return None;
        }
    }
}

pub fn is_wsl_path(path: &Path, wsl_distro: Option<&str>) -> bool {
    if wsl_distro.is_some_and(|d| !d.trim().is_empty()) {
        return true;
    }
    let s = path.to_string_lossy();
    let lower = s.to_ascii_lowercase();
    lower.starts_with(r"\\wsl$\")
        || lower.starts_with(r"\\wsl.localhost\")
        || lower.starts_with("//wsl$/")
        || lower.starts_with("//wsl.localhost/")
}

/// Preflight check that routes unsupported repositories automatically to system `git` CLI:
/// WSL paths, submodules (`.gitmodules`), sparse-checkout (`core.sparseCheckout`), and
/// `textconv`/clean-smudge diff filters.
pub fn detect_cli_fallback_reason(
    worktree_path: &Path,
    wsl_distro: Option<&str>,
    mode: GitMode,
) -> Option<FallbackReason> {
    if mode == GitMode::CliOnly {
        return Some(FallbackReason::FeatureFlagDisabled);
    }
    if is_wsl_path(worktree_path, wsl_distro) {
        return Some(FallbackReason::WslPath);
    }
    let dirs = resolve_git_dirs(worktree_path)?;

    // Submodules: `.gitmodules` in worktree root or `.git/modules` directory with entries.
    if dirs.worktree_root.join(".gitmodules").is_file() {
        return Some(FallbackReason::SubmodulesPresent);
    }

    // Config inspection on common_dir/config and linked worktree config.worktree.
    let mut config_files = vec![dirs.common_dir.join("config")];
    if dirs.is_linked_worktree {
        config_files.push(dirs.git_dir.join("config.worktree"));
    }
    for cfg_path in &config_files {
        if let Ok(text) = fs::read_to_string(cfg_path) {
            if config_enables_sparse_checkout(&text) {
                return Some(FallbackReason::SparseCheckoutEnabled);
            }
            if config_has_textconv_or_filter(&text) {
                return Some(FallbackReason::TextconvOrFilterConfigured);
            }
        }
    }

    // `.gitattributes` or `$GIT_COMMON_DIR/info/attributes` referencing `diff=` or `filter=`.
    let attr_files = [
        dirs.worktree_root.join(".gitattributes"),
        dirs.common_dir.join("info").join("attributes"),
    ];
    for attr_path in &attr_files {
        if let Ok(text) = fs::read_to_string(attr_path) {
            if attributes_require_cli_diff_or_filter(&text) {
                return Some(FallbackReason::TextconvOrFilterConfigured);
            }
        }
    }

    None
}

fn config_enables_sparse_checkout(config_text: &str) -> bool {
    let mut in_core = false;
    for raw_line in config_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            let section = line[1..line.len() - 1].trim().to_ascii_lowercase();
            in_core = section == "core";
            continue;
        }
        if in_core {
            if let Some((key, val)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("sparsecheckout")
                    && val.trim().eq_ignore_ascii_case("true")
                {
                    return true;
                }
            }
        }
    }
    false
}

fn config_has_textconv_or_filter(config_text: &str) -> bool {
    let mut in_diff_or_filter = false;
    for raw_line in config_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            let section = line[1..line.len() - 1].trim().to_ascii_lowercase();
            in_diff_or_filter = section.starts_with("diff ") || section.starts_with("filter ");
            continue;
        }
        if in_diff_or_filter {
            if let Some((key, _)) = line.split_once('=') {
                let k = key.trim().to_ascii_lowercase();
                if k == "textconv" || k == "clean" || k == "smudge" {
                    return true;
                }
            }
        }
    }
    false
}

fn attributes_require_cli_diff_or_filter(attr_text: &str) -> bool {
    for raw_line in attr_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        for token in line.split_whitespace().skip(1) {
            if token.starts_with("filter=") || token.starts_with("diff=") {
                return true;
            }
        }
    }
    false
}
