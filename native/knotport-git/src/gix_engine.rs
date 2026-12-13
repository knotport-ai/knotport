use crate::cli::{count_untracked_file_lines, is_binary_buffer, is_inside_nested_worktrees};
use crate::types::{
    AheadBehind, BlobBatchResult, BlobReadResult, ExecutionEngine, FileStatus, GitError, HeadInfo,
    RefEntry, RefListResult, StagingArea, StatusEntry, StatusOptions, StatusSnapshot,
    UpstreamStatus,
};
use bstr::ByteSlice;
use imara_diff::{Algorithm, Diff, InternedInput};
use std::collections::HashSet;
use std::path::Path;

const MAX_NUMSTAT_DIFF_BYTES: u64 = 8 * 1024 * 1024;

/// Opens a fresh `gix::Repository` scoped strictly to `worktree_path`.
/// Opening per worktree guarantees index/untracked/fsmonitor state is never shared across worktrees.
fn open_repo(worktree_path: &Path) -> Result<gix::Repository, GitError> {
    gix::discover(worktree_path).map_err(|err| GitError::Other(err.to_string()))
}

fn resolve_upstream_for_branch(
    repo: &gix::Repository,
    branch_short: &str,
) -> (Option<String>, Option<String>) {
    let config = repo.config_snapshot();
    let remote_key = format!("branch.{branch_short}.remote");
    let merge_key = format!("branch.{branch_short}.merge");
    let Some(remote_bytes) = config.string(remote_key.as_str()) else {
        return (None, None);
    };
    let Some(merge_bytes) = config.string(merge_key.as_str()) else {
        return (None, None);
    };
    let remote = remote_bytes.to_str_lossy();
    let merge = merge_bytes.to_str_lossy();
    let merge_short = merge.strip_prefix("refs/heads/").unwrap_or(&merge);

    let full_upstream_ref = if remote == "." {
        format!("refs/heads/{merge_short}")
    } else {
        format!("refs/remotes/{remote}/{merge_short}")
    };

    let Ok(Some(mut r)) = repo.try_find_reference(&full_upstream_ref) else {
        return (None, None);
    };
    let upstream_name = if remote == "." {
        merge_short.to_string()
    } else {
        format!("{remote}/{merge_short}")
    };
    let upstream_oid = r.peel_to_id().ok().map(|id| id.to_hex().to_string());
    (Some(upstream_name), upstream_oid)
}

pub fn gix_head_and_branch(worktree_path: &Path) -> Result<HeadInfo, GitError> {
    let repo = open_repo(worktree_path)?;
    let mut head = repo
        .head()
        .map_err(|err| GitError::Other(err.to_string()))?;

    let branch = head
        .referent_name()
        .map(|name| name.shorten().to_str_lossy().into_owned());
    let is_unborn = head.is_unborn();
    let is_detached = head.is_detached();
    let head_oid = if is_unborn {
        None
    } else {
        head.try_peel_to_id()
            .ok()
            .flatten()
            .map(|id| id.to_hex().to_string())
    };

    let (upstream_name, upstream_oid) = match branch.as_deref() {
        Some(short) => resolve_upstream_for_branch(&repo, short),
        None => (None, None),
    };

    Ok(HeadInfo {
        head_oid,
        branch,
        is_detached,
        is_unborn,
        upstream_name,
        upstream_oid,
        engine: ExecutionEngine::Gix,
    })
}

pub fn gix_for_each_ref(
    worktree_path: &Path,
    prefix: Option<&str>,
) -> Result<RefListResult, GitError> {
    let repo = open_repo(worktree_path)?;
    let platform = repo
        .references()
        .map_err(|err| GitError::Other(err.to_string()))?;

    let mut refs = Vec::new();
    let iter = match prefix.filter(|p| !p.is_empty()) {
        Some(p) => platform
            .prefixed(p)
            .map_err(|err| GitError::Other(err.to_string()))?,
        None => platform
            .all()
            .map_err(|err| GitError::Other(err.to_string()))?,
    };

    for item in iter {
        let mut r = match item {
            Ok(r) => r,
            Err(err) => return Err(GitError::Other(err.to_string())),
        };
        let full_name = r.name().as_bstr().to_str_lossy().into_owned();
        let short_name = r.name().shorten().to_str_lossy().into_owned();
        let (is_symbolic, symbolic_target) = match r.target() {
            gix::refs::TargetRef::Symbolic(sym) => {
                (true, Some(sym.as_bstr().to_str_lossy().into_owned()))
            }
            gix::refs::TargetRef::Object(_) => (false, None),
        };
        let target_oid = r.peel_to_id().ok().map(|id| id.to_hex().to_string());
        refs.push(RefEntry {
            full_name,
            short_name,
            target_oid,
            is_symbolic,
            symbolic_target,
        });
    }

    refs.sort();
    Ok(RefListResult {
        refs,
        engine: ExecutionEngine::Gix,
    })
}

pub fn gix_cat_file_batch(
    worktree_path: &Path,
    oids: &[String],
) -> Result<BlobBatchResult, GitError> {
    gix_cat_file_batch_with_limit(worktree_path, oids, None)
}

pub fn gix_cat_file_batch_with_limit(
    worktree_path: &Path,
    oids: &[String],
    max_bytes: Option<u64>,
) -> Result<BlobBatchResult, GitError> {
    if oids.is_empty() {
        return Ok(BlobBatchResult {
            blobs: Vec::new(),
            engine: ExecutionEngine::Gix,
        });
    }
    let repo = open_repo(worktree_path)?;
    let mut blobs = Vec::with_capacity(oids.len());

    for req in oids {
        let resolved_id = match gix::ObjectId::from_hex(req.as_bytes()) {
            Ok(id) => Some(id),
            Err(_) => repo
                .rev_parse_single(req.as_bytes())
                .ok()
                .map(|id| id.detach()),
        };

        let Some(id) = resolved_id else {
            blobs.push(BlobReadResult {
                oid: req.clone(),
                found: false,
                object_kind: None,
                size: None,
                content: None,
            });
            continue;
        };

        // Check header size first so oversized blobs never allocate or decompress into RAM.
        if let Some(cap) = max_bytes {
            match repo.try_find_header(id) {
                Ok(Some(hdr)) => {
                    let size = hdr.size();
                    if size > cap {
                        let object_kind = match hdr.kind() {
                            gix::object::Kind::Blob => "blob",
                            gix::object::Kind::Tree => "tree",
                            gix::object::Kind::Commit => "commit",
                            gix::object::Kind::Tag => "tag",
                        }
                        .to_string();
                        blobs.push(BlobReadResult {
                            oid: id.to_hex().to_string(),
                            found: true,
                            object_kind: Some(object_kind),
                            size: Some(size),
                            content: None,
                        });
                        continue;
                    }
                }
                Ok(None) => {
                    blobs.push(BlobReadResult {
                        oid: req.clone(),
                        found: false,
                        object_kind: None,
                        size: None,
                        content: None,
                    });
                    continue;
                }
                Err(err) => return Err(GitError::Other(err.to_string())),
            }
        }

        match repo.try_find_object(id) {
            Ok(Some(obj)) => {
                let object_kind = match obj.kind {
                    gix::object::Kind::Blob => "blob",
                    gix::object::Kind::Tree => "tree",
                    gix::object::Kind::Commit => "commit",
                    gix::object::Kind::Tag => "tag",
                }
                .to_string();
                let data = obj.detach().data;
                let size = data.len() as u64;
                blobs.push(BlobReadResult {
                    oid: id.to_hex().to_string(),
                    found: true,
                    object_kind: Some(object_kind),
                    size: Some(size),
                    content: Some(data),
                });
            }
            Ok(None) => {
                blobs.push(BlobReadResult {
                    oid: req.clone(),
                    found: false,
                    object_kind: None,
                    size: None,
                    content: None,
                });
            }
            Err(err) => return Err(GitError::Other(err.to_string())),
        }
    }

    Ok(BlobBatchResult {
        blobs,
        engine: ExecutionEngine::Gix,
    })
}

fn count_commits_ahead_behind_ids(
    repo: &gix::Repository,
    local_id: gix::ObjectId,
    upstream_id: gix::ObjectId,
) -> Result<(usize, usize), GitError> {
    if local_id == upstream_id {
        return Ok((0, 0));
    }
    let ahead = repo
        .rev_walk([local_id])
        .with_hidden([upstream_id])
        .all()
        .map_err(|err| GitError::Other(err.to_string()))?
        .filter_map(Result::ok)
        .count();
    let behind = repo
        .rev_walk([upstream_id])
        .with_hidden([local_id])
        .all()
        .map_err(|err| GitError::Other(err.to_string()))?
        .filter_map(Result::ok)
        .count();
    Ok((ahead, behind))
}

pub fn gix_rev_list_ahead_behind(
    worktree_path: &Path,
    local_rev: &str,
    upstream_rev: &str,
) -> Result<AheadBehind, GitError> {
    let repo = open_repo(worktree_path)?;
    let local_id = repo
        .rev_parse_single(local_rev.as_bytes())
        .map_err(|err| GitError::Other(err.to_string()))?
        .detach();
    let upstream_id = repo
        .rev_parse_single(upstream_rev.as_bytes())
        .map_err(|err| GitError::Other(err.to_string()))?
        .detach();

    let (ahead, behind) = count_commits_ahead_behind_ids(&repo, local_id, upstream_id)?;
    Ok(AheadBehind {
        ahead,
        behind,
        engine: ExecutionEngine::Gix,
    })
}

/// Computes exact `(added, removed)` line counts between two byte slices using Myers diff,
/// returning `(None, None)` for binary files (NUL byte in first 8000 bytes, matching `git diff --numstat`).
pub(crate) fn compute_numstat_bytes(old: &[u8], new: &[u8]) -> (Option<u64>, Option<u64>) {
    if is_binary_buffer(old) || is_binary_buffer(new) {
        return (None, None);
    }
    if old == new {
        return (Some(0), Some(0));
    }
    let input = InternedInput::new(old, new);
    let mut diff = Diff::compute(Algorithm::Myers, &input);
    diff.postprocess_lines(&input);
    (
        Some(diff.count_additions() as u64),
        Some(diff.count_removals() as u64),
    )
}

fn read_blob_bytes_bounded(repo: &gix::Repository, oid: Option<gix::ObjectId>) -> Option<Vec<u8>> {
    let id = match oid {
        Some(id) if !id.is_null() => id,
        _ => return Some(Vec::new()),
    };
    if let Ok(Some(hdr)) = repo.try_find_header(id) {
        if hdr.size() > MAX_NUMSTAT_DIFF_BYTES {
            return None;
        }
    }
    match repo.try_find_object(id) {
        Ok(Some(obj)) => {
            let data = obj.detach().data;
            if data.len() as u64 > MAX_NUMSTAT_DIFF_BYTES {
                None
            } else {
                Some(data)
            }
        }
        _ => Some(Vec::new()),
    }
}

fn read_worktree_bytes_bounded(worktree_root: &Path, rel_path: &str) -> Option<Vec<u8>> {
    let abs = worktree_root.join(rel_path);
    let meta = std::fs::symlink_metadata(&abs).ok()?;
    if meta.file_type().is_symlink() {
        let target = std::fs::read_link(&abs).ok()?;
        return Some(target.to_string_lossy().as_bytes().to_vec());
    }
    if !meta.is_file() || meta.len() > MAX_NUMSTAT_DIFF_BYTES {
        return None;
    }
    std::fs::read(&abs).ok()
}

fn compute_numstat_optional(old: Option<Vec<u8>>, new: Option<Vec<u8>>) -> (Option<u64>, Option<u64>) {
    match (old, new) {
        (Some(o), Some(n)) => compute_numstat_bytes(&o, &n),
        _ => (None, None),
    }
}

pub fn gix_status_with_numstat(
    worktree_path: &Path,
    options: &StatusOptions,
) -> Result<StatusSnapshot, GitError> {
    let repo = open_repo(worktree_path)?;
    let worktree_root = repo
        .workdir()
        .ok_or_else(|| GitError::Other("bare repository has no worktree".into()))?
        .to_path_buf();

    // 1. HEAD, branch, upstream, and ahead/behind.
    let mut head = repo
        .head()
        .map_err(|err| GitError::Other(err.to_string()))?;
    let branch = head
        .referent_name()
        .map(|name| name.shorten().to_str_lossy().into_owned());
    let is_unborn = head.is_unborn();
    let head_oid_val = if is_unborn {
        None
    } else {
        head.try_peel_to_id().ok().flatten().map(|id| id.detach())
    };
    let head_oid = head_oid_val.map(|id| id.to_hex().to_string());

    let (upstream_name, upstream_oid_str) = match branch.as_deref() {
        Some(short) => resolve_upstream_for_branch(&repo, short),
        None => (None, None),
    };
    let (ahead, behind) = match (
        head_oid_val,
        upstream_oid_str
            .as_deref()
            .and_then(|s| gix::ObjectId::from_hex(s.as_bytes()).ok()),
    ) {
        (Some(local_id), Some(up_id)) => count_commits_ahead_behind_ids(&repo, local_id, up_id)?,
        _ => (0, 0),
    };

    // 2. Run gix status (both HEAD->index and index->worktree + dirwalk for untracked files).
    // Pass a negative pathspec `:!.worktrees` so gix stops recursion immediately on `.worktrees/`
    // without descending into nested worktree directories.
    let status_platform = repo
        .status(gix::progress::Discard)
        .map_err(|err| GitError::Other(err.to_string()))?
        .untracked_files(gix::status::UntrackedFiles::Files)
        .index_worktree_submodules(gix::status::Submodule::Given {
            ignore: gix::submodule::config::Ignore::All,
            check_dirty: false,
        })
        .index_worktree_rewrites(None)
        .tree_index_track_renames(gix::status::tree_index::TrackRenames::AsConfigured);

    let patterns = vec![gix::bstr::BString::from(":!.worktrees")];
    let iter = status_platform
        .into_iter(patterns)
        .map_err(|err| GitError::Other(err.to_string()))?;

    let mut entries: Vec<StatusEntry> = Vec::new();
    let mut seen_untracked: HashSet<String> = HashSet::new();

    for item_res in iter {
        let item = item_res.map_err(|err| GitError::Other(err.to_string()))?;
        match item {
            gix::status::Item::TreeIndex(change) => {
                use gix::diff::index::Change;
                match change {
                    Change::Addition { location, id, .. } => {
                        let path = location.to_str_lossy().into_owned();
                        let (added, removed) = if options.include_line_stats {
                            let new_bytes = read_blob_bytes_bounded(&repo, Some(id.into_owned()));
                            compute_numstat_optional(Some(Vec::new()), new_bytes)
                        } else {
                            (None, None)
                        };
                        entries.push(StatusEntry {
                            path,
                            status: FileStatus::Added,
                            area: StagingArea::Staged,
                            old_path: None,
                            added,
                            removed,
                        });
                    }
                    Change::Deletion { location, id, .. } => {
                        let path = location.to_str_lossy().into_owned();
                        let (added, removed) = if options.include_line_stats {
                            let old_bytes = read_blob_bytes_bounded(&repo, Some(id.into_owned()));
                            compute_numstat_optional(old_bytes, Some(Vec::new()))
                        } else {
                            (None, None)
                        };
                        entries.push(StatusEntry {
                            path,
                            status: FileStatus::Deleted,
                            area: StagingArea::Staged,
                            old_path: None,
                            added,
                            removed,
                        });
                    }
                    Change::Modification {
                        location,
                        previous_id,
                        id,
                        ..
                    } => {
                        let path = location.to_str_lossy().into_owned();
                        let (added, removed) = if options.include_line_stats {
                            let old_bytes =
                                read_blob_bytes_bounded(&repo, Some(previous_id.into_owned()));
                            let new_bytes = read_blob_bytes_bounded(&repo, Some(id.into_owned()));
                            compute_numstat_optional(old_bytes, new_bytes)
                        } else {
                            (None, None)
                        };
                        entries.push(StatusEntry {
                            path,
                            status: FileStatus::Modified,
                            area: StagingArea::Staged,
                            old_path: None,
                            added,
                            removed,
                        });
                    }
                    Change::Rewrite {
                        source_location,
                        source_id,
                        location,
                        id,
                        copy,
                        ..
                    } => {
                        let old_path = source_location.to_str_lossy().into_owned();
                        let path = location.to_str_lossy().into_owned();
                        let (added, removed) = if options.include_line_stats {
                            let old_bytes =
                                read_blob_bytes_bounded(&repo, Some(source_id.into_owned()));
                            let new_bytes = read_blob_bytes_bounded(&repo, Some(id.into_owned()));
                            compute_numstat_optional(old_bytes, new_bytes)
                        } else {
                            (None, None)
                        };
                        entries.push(StatusEntry {
                            path,
                            status: if copy {
                                FileStatus::Copied
                            } else {
                                FileStatus::Renamed
                            },
                            area: StagingArea::Staged,
                            old_path: Some(old_path),
                            added,
                            removed,
                        });
                    }
                }
            }
            gix::status::Item::IndexWorktree(iw_item) => {
                use gix::status::index_worktree::Item as IwItem;
                match iw_item {
                    IwItem::Modification {
                        rela_path,
                        entry,
                        status,
                        ..
                    } => {
                        let path = rela_path.to_str_lossy().into_owned();
                        use gix::status::plumbing::index_as_worktree::EntryStatus;
                        let file_status = match status {
                            EntryStatus::Change(change) => {
                                use gix::status::plumbing::index_as_worktree::Change;
                                match change {
                                    Change::Removed => Some(FileStatus::Deleted),
                                    Change::Type { .. } | Change::Modification { .. } => {
                                        Some(FileStatus::Modified)
                                    }
                                    Change::SubmoduleModification(_) => None,
                                }
                            }
                            EntryStatus::IntentToAdd => Some(FileStatus::Added),
                            EntryStatus::Conflict { .. } => Some(FileStatus::Modified),
                            EntryStatus::NeedsUpdate(_) => None,
                        };
                        let Some(st) = file_status else {
                            continue;
                        };
                        let (added, removed) = if options.include_line_stats {
                            let old_bytes = read_blob_bytes_bounded(&repo, Some(entry.id));
                            let new_bytes = match st {
                                FileStatus::Deleted => Some(Vec::new()),
                                _ => read_worktree_bytes_bounded(&worktree_root, &path),
                            };
                            compute_numstat_optional(old_bytes, new_bytes)
                        } else {
                            (None, None)
                        };
                        entries.push(StatusEntry {
                            path,
                            status: st,
                            area: StagingArea::Unstaged,
                            old_path: None,
                            added,
                            removed,
                        });
                    }
                    IwItem::DirectoryContents { entry, .. } => {
                        use gix::dir::entry::Status as DirStatus;
                        if !matches!(entry.status, DirStatus::Untracked) {
                            continue;
                        }
                        let path = entry.rela_path.to_str_lossy().into_owned();
                        // Stop recursion immediately on nested `.worktrees/` paths.
                        if is_inside_nested_worktrees(&path) {
                            continue;
                        }
                        // Skip directories (e.g. nested bare/git repos emitted as untracked dirs).
                        let abs = worktree_root.join(&path);
                        let is_dir = std::fs::symlink_metadata(&abs)
                            .map(|m| m.is_dir())
                            .unwrap_or(false);
                        if is_dir {
                            continue;
                        }
                        if !seen_untracked.insert(path.clone()) {
                            continue;
                        }
                        let added = if options.include_line_stats {
                            count_untracked_file_lines(&abs)
                        } else {
                            None
                        };
                        entries.push(StatusEntry {
                            path,
                            status: FileStatus::Untracked,
                            area: StagingArea::Untracked,
                            old_path: None,
                            added,
                            removed: None,
                        });
                    }
                    IwItem::Rewrite {
                        source,
                        dirwalk_entry,
                        copy,
                        ..
                    } => {
                        let old_path = source.rela_path().to_str_lossy().into_owned();
                        let path = dirwalk_entry.rela_path.to_str_lossy().into_owned();
                        if is_inside_nested_worktrees(&path) {
                            continue;
                        }
                        let (added, removed) = if options.include_line_stats {
                            let old_bytes = match source {
                                gix::status::index_worktree::RewriteSource::RewriteFromIndex {
                                    source_entry,
                                    ..
                                } => read_blob_bytes_bounded(&repo, Some(source_entry.id)),
                                gix::status::index_worktree::RewriteSource::CopyFromDirectoryEntry {
                                    source_dirwalk_entry,
                                    ..
                                } => read_worktree_bytes_bounded(
                                    &worktree_root,
                                    &source_dirwalk_entry.rela_path.to_str_lossy(),
                                ),
                            };
                            let new_bytes = read_worktree_bytes_bounded(&worktree_root, &path);
                            compute_numstat_optional(old_bytes, new_bytes)
                        } else {
                            (None, None)
                        };
                        entries.push(StatusEntry {
                            path,
                            status: if copy {
                                FileStatus::Copied
                            } else {
                                FileStatus::Renamed
                            },
                            area: StagingArea::Unstaged,
                            old_path: Some(old_path),
                            added,
                            removed,
                        });
                    }
                }
            }
        }
    }

    entries.sort();

    Ok(StatusSnapshot {
        head: head_oid,
        branch,
        upstream: UpstreamStatus {
            has_upstream: upstream_name.is_some(),
            upstream_name,
            ahead,
            behind,
        },
        entries,
        engine: ExecutionEngine::Gix,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn gix_cat_file_batch_with_limit_skips_content_for_oversized_blob() {
        let dir = tempfile::TempDir::new().unwrap();
        let run = |args: &[&str]| {
            let out = Command::new("git")
                .arg("-C")
                .arg(dir.path())
                .args(args)
                .env("GIT_AUTHOR_NAME", "T")
                .env("GIT_AUTHOR_EMAIL", "t@k.local")
                .env("GIT_COMMITTER_NAME", "T")
                .env("GIT_COMMITTER_EMAIL", "t@k.local")
                .output()
                .unwrap();
            assert!(out.status.success());
        };
        run(&["init", "-b", "main"]);
        std::fs::write(dir.path().join("big.txt"), "x".repeat(4096)).unwrap();
        std::fs::write(dir.path().join("small.txt"), "hi\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "init"]);

        let batch = gix_cat_file_batch_with_limit(
            dir.path(),
            &["HEAD:big.txt".into(), "HEAD:small.txt".into()],
            Some(512),
        )
        .unwrap();
        assert_eq!(batch.blobs.len(), 2);
        assert!(batch.blobs[0].found);
        assert_eq!(batch.blobs[0].size, Some(4096));
        assert!(
            batch.blobs[0].content.is_none(),
            "oversized blob must skip loading content bytes"
        );
        assert!(batch.blobs[1].found);
        assert_eq!(batch.blobs[1].content.as_deref(), Some(b"hi\n".as_slice()));
    }
}
