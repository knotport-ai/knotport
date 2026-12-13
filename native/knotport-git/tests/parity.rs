use knotport_git::{
    detect_cli_fallback_reason, resolve_git_dirs, ExecutionEngine, FallbackReason, FileStatus,
    GitMode, GitService, GitServiceConfig, Priority, StagingArea, StatusOptions,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "Knotport Parity")
        .env("GIT_AUTHOR_EMAIL", "parity@knotport.local")
        .env("GIT_COMMITTER_NAME", "Knotport Parity")
        .env("GIT_COMMITTER_EMAIL", "parity@knotport.local")
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {:?} failed in {}:\nstdout: {}\nstderr: {}",
        args,
        dir.display(),
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn init_repo_with_origin() -> (TempDir, PathBuf, PathBuf) {
    let tmp = TempDir::new().expect("tempdir");
    let origin = tmp.path().join("origin.git");
    let main_repo = tmp.path().join("main-repo");
    fs::create_dir_all(&origin).unwrap();
    fs::create_dir_all(&main_repo).unwrap();

    git(&origin, &["init", "--bare", "-b", "main"]);
    git(&main_repo, &["init", "-b", "main"]);
    git(&main_repo, &["config", "user.name", "Knotport Parity"]);
    git(
        &main_repo,
        &["config", "user.email", "parity@knotport.local"],
    );
    git(&main_repo, &["remote", "add", "origin", origin.to_str().unwrap()]);

    fs::create_dir_all(main_repo.join("src")).unwrap();
    fs::write(
        main_repo.join("src/alpha.txt"),
        "line1\nline2\nline3\nline4\n",
    )
    .unwrap();
    fs::write(
        main_repo.join("src/beta.txt"),
        "hello\nworld\nfoo\nbar\nbaz\n",
    )
    .unwrap();
    fs::write(
        main_repo.join("src/to_rename.txt"),
        "unique content line 1\nunique content line 2\nunique content line 3\nunique content line 4\n",
    )
    .unwrap();
    fs::write(main_repo.join("src/to_delete_staged.txt"), "gone1\ngone2\n").unwrap();
    fs::write(
        main_repo.join("src/to_delete_unstaged.txt"),
        "drop1\ndrop2\ndrop3\n",
    )
    .unwrap();
    fs::write(main_repo.join("src/bin.dat"), b"\x00\x01\x02\x03binary").unwrap();
    fs::write(main_repo.join(".gitignore"), "*.ignored\n").unwrap();

    git(&main_repo, &["add", "."]);
    git(&main_repo, &["commit", "-m", "initial commit"]);
    git(&main_repo, &["push", "-u", "origin", "main"]);

    (tmp, origin, main_repo)
}

fn apply_dirty_changes(repo: &Path) {
    // 1. Both staged and unstaged modification on the same file.
    fs::write(
        repo.join("src/alpha.txt"),
        "line1\nline2-staged\nline3\nline4\nline5-staged\n",
    )
    .unwrap();
    git(repo, &["add", "src/alpha.txt"]);
    fs::write(
        repo.join("src/alpha.txt"),
        "line1\nline2-staged\nline3\nline4\nline5-staged\nline6-unstaged\n",
    )
    .unwrap();

    // 2. Unstaged-only modification.
    fs::write(repo.join("src/beta.txt"), "hello\nWORLD\nfoo\nbaz\n").unwrap();

    // 3. Staged new file.
    fs::write(repo.join("src/added.txt"), "new1\nnew2\nnew3").unwrap();
    git(repo, &["add", "src/added.txt"]);

    // 4. Staged rename (`git mv`).
    git(repo, &["mv", "src/to_rename.txt", "src/renamed.txt"]);

    // 5. Staged deletion & unstaged deletion.
    git(repo, &["rm", "src/to_delete_staged.txt"]);
    fs::remove_file(repo.join("src/to_delete_unstaged.txt")).unwrap();

    // 6. Binary modification (numstat must report None/None).
    fs::write(repo.join("src/bin.dat"), b"\x00\x01\x02\x03binary-updated").unwrap();

    // 7. Untracked text, empty, binary, nested files, plus ignored file.
    fs::create_dir_all(repo.join("untracked_dir/nested")).unwrap();
    fs::write(
        repo.join("untracked_dir/nested/note.txt"),
        "u1\nu2\nu3\n",
    )
    .unwrap();
    fs::write(repo.join("empty.txt"), "").unwrap();
    fs::write(repo.join("untracked.bin"), b"\x00\xff\xfe").unwrap();
    fs::write(repo.join("skip.ignored"), "must not appear\n").unwrap();

    // 8. Nested `.worktrees/` directory with files inside (recursion must stop immediately).
    fs::create_dir_all(repo.join(".worktrees/sub-wt/deep")).unwrap();
    fs::write(
        repo.join(".worktrees/sub-wt/deep/leak.txt"),
        "should never leak\n",
    )
    .unwrap();
}

#[tokio::test]
async fn field_by_field_parity_on_main_repo_and_linked_worktree() {
    let (_tmp, _origin, main_repo) = init_repo_with_origin();

    // Create diverged commits on a feature branch in a linked worktree so ahead/behind are non-zero.
    git(&main_repo, &["checkout", "-b", "feature/wt"]);
    fs::write(main_repo.join("src/shared.txt"), "base\n").unwrap();
    git(&main_repo, &["add", "src/shared.txt"]);
    git(&main_repo, &["commit", "-m", "feature base"]);
    git(&main_repo, &["push", "-u", "origin", "feature/wt"]);

    // Advance origin/feature/wt by 2 commits, then rewind local branch by 2 and add 3 local commits
    // so local is ahead=3, behind=2 relative to origin/feature/wt.
    let base_sha = git(&main_repo, &["rev-parse", "HEAD"]);
    for i in 1..=2 {
        fs::write(main_repo.join(format!("upstream_{i}.txt")), format!("u{i}\n")).unwrap();
        git(&main_repo, &["add", "."]);
        git(&main_repo, &["commit", "-m", &format!("upstream {i}")]);
    }
    git(&main_repo, &["push", "origin", "feature/wt"]);
    git(&main_repo, &["reset", "--hard", &base_sha]);
    git(&main_repo, &["checkout", "main"]);

    // Add a linked worktree checked out on `feature/wt` and add 3 local commits.
    let linked_wt = _tmp.path().join("linked-wt");
    git(
        &main_repo,
        &["worktree", "add", linked_wt.to_str().unwrap(), "feature/wt"],
    );
    for i in 1..=3 {
        fs::write(linked_wt.join(format!("local_{i}.txt")), format!("l{i}\n")).unwrap();
        git(&linked_wt, &["add", "."]);
        git(&linked_wt, &["commit", "-m", &format!("local {i}")]);
    }

    // Verify linked worktree `.git` file resolution separates gitdir & commondir.
    let main_dirs = resolve_git_dirs(&main_repo).expect("main dirs");
    assert!(!main_dirs.is_linked_worktree);
    let wt_dirs = resolve_git_dirs(&linked_wt).expect("wt dirs");
    assert!(wt_dirs.is_linked_worktree);
    assert_ne!(wt_dirs.git_dir, wt_dirs.common_dir);

    // Apply rich dirty working tree state to BOTH main repo and linked worktree.
    apply_dirty_changes(&main_repo);
    apply_dirty_changes(&linked_wt);

    let service = GitService::new(GitServiceConfig::default());

    for (label, target) in [("main_repo", &main_repo), ("linked_worktree", &linked_wt)] {
        // 1. Status + numstat parity
        let gix_status = service
            .status_with_numstat(
                target,
                StatusOptions {
                    include_line_stats: true,
                    wsl_distro: None,
                    mode_override: Some(GitMode::Auto),
                },
                Priority::Interactive,
            )
            .await
            .expect("gix status");
        let cli_status = service
            .status_with_numstat(
                target,
                StatusOptions {
                    include_line_stats: true,
                    wsl_distro: None,
                    mode_override: Some(GitMode::CliOnly),
                },
                Priority::Interactive,
            )
            .await
            .expect("cli status");

        assert_eq!(gix_status.engine, ExecutionEngine::Gix, "{label}: expected gix");
        assert!(
            matches!(
                cli_status.engine,
                ExecutionEngine::GitCli {
                    reason: FallbackReason::FeatureFlagDisabled
                }
            ),
            "{label}: expected cli"
        );
        assert_eq!(
            gix_status.normalized_for_parity(),
            cli_status.normalized_for_parity(),
            "{label}: field-by-field status+numstat parity mismatch!\ngix: {gix_status:#?}\ncli: {cli_status:#?}"
        );

        // Verify nested `.worktrees/` never leaked.
        assert!(
            !gix_status
                .entries
                .iter()
                .any(|e| e.path.contains(".worktrees")),
            "{label}: nested .worktrees leaked into status"
        );

        // Verify key entry types & counts exist.
        assert!(gix_status.entries.iter().any(|e| {
            e.path == "src/renamed.txt"
                && e.old_path.as_deref() == Some("src/to_rename.txt")
                && e.status == FileStatus::Renamed
                && e.area == StagingArea::Staged
        }));
        assert!(gix_status.entries.iter().any(|e| {
            e.path == "src/bin.dat" && e.added.is_none() && e.removed.is_none()
        }));

        if label == "linked_worktree" {
            assert_eq!(gix_status.branch.as_deref(), Some("feature/wt"));
            assert!(gix_status.upstream.has_upstream);
            assert_eq!(
                gix_status.upstream.upstream_name.as_deref(),
                Some("origin/feature/wt")
            );
            assert_eq!(gix_status.upstream.ahead, 3);
            assert_eq!(gix_status.upstream.behind, 2);
        }

        // 2. HEAD & branch parity
        let gix_head = service
            .head_and_branch(target, Priority::Interactive, None, Some(GitMode::Auto))
            .await
            .unwrap();
        let cli_head = service
            .head_and_branch(target, Priority::Interactive, None, Some(GitMode::CliOnly))
            .await
            .unwrap();
        assert_eq!(gix_head.engine, ExecutionEngine::Gix);
        assert_eq!(gix_head.parity_key(), cli_head.parity_key());

        // 3. for-each-ref parity
        let gix_refs = service
            .for_each_ref(
                target,
                Some("refs/heads".into()),
                Priority::Background,
                None,
                Some(GitMode::Auto),
            )
            .await
            .unwrap();
        let cli_refs = service
            .for_each_ref(
                target,
                Some("refs/heads".into()),
                Priority::Background,
                None,
                Some(GitMode::CliOnly),
            )
            .await
            .unwrap();
        assert_eq!(gix_refs.engine, ExecutionEngine::Gix);
        assert_eq!(gix_refs.refs, cli_refs.refs);

        // 4. cat-file blob batch read parity (existing text, existing binary, missing OID)
        let alpha_oid = git(target, &["rev-parse", "HEAD:src/alpha.txt"]);
        let bin_oid = git(target, &["rev-parse", "HEAD:src/bin.dat"]);
        let missing_oid = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef".to_string();
        let oids = vec![alpha_oid, bin_oid, missing_oid];

        let gix_blobs = service
            .cat_file_batch(target, oids.clone(), Priority::Interactive, None, Some(GitMode::Auto))
            .await
            .unwrap();
        let cli_blobs = service
            .cat_file_batch(target, oids, Priority::Interactive, None, Some(GitMode::CliOnly))
            .await
            .unwrap();
        assert_eq!(gix_blobs.engine, ExecutionEngine::Gix);
        assert_eq!(gix_blobs.blobs, cli_blobs.blobs);
        assert!(gix_blobs.blobs[0].found);
        assert!(gix_blobs.blobs[1].found);
        assert!(!gix_blobs.blobs[2].found);
    }

    // 5. rev-list ahead/behind parity
    let gix_ab = service
        .rev_list_ahead_behind(
            &linked_wt,
            "HEAD",
            "origin/feature/wt",
            Priority::Interactive,
            None,
            Some(GitMode::Auto),
        )
        .await
        .unwrap();
    let cli_ab = service
        .rev_list_ahead_behind(
            &linked_wt,
            "HEAD",
            "origin/feature/wt",
            Priority::Interactive,
            None,
            Some(GitMode::CliOnly),
        )
        .await
        .unwrap();
    assert_eq!(gix_ab.engine, ExecutionEngine::Gix);
    assert_eq!((gix_ab.ahead, gix_ab.behind), (cli_ab.ahead, cli_ab.behind));
    assert_eq!((gix_ab.ahead, gix_ab.behind), (3, 2));
}

#[tokio::test]
async fn automatic_cli_fallback_for_submodules_sparse_checkout_textconv_and_wsl() {
    let (_tmp, _origin, main_repo) = init_repo_with_origin();
    let service = GitService::default();

    // 1. WSL path detection -> automatic CLI fallback.
    assert_eq!(
        detect_cli_fallback_reason(
            Path::new(r"\\wsl$\Ubuntu\home\user\repo"),
            None,
            GitMode::Auto
        ),
        Some(FallbackReason::WslPath)
    );
    assert_eq!(
        detect_cli_fallback_reason(&main_repo, Some("Ubuntu"), GitMode::Auto),
        Some(FallbackReason::WslPath)
    );

    // 2. Submodules (`.gitmodules` present) -> automatic CLI fallback with valid status result.
    fs::write(
        main_repo.join(".gitmodules"),
        "[submodule \"sub\"]\n\tpath = sub\n\turl = https://example.invalid/sub.git\n",
    )
    .unwrap();
    let sub_status = service
        .status_with_numstat(&main_repo, StatusOptions::default(), Priority::Interactive)
        .await
        .unwrap();
    assert_eq!(
        sub_status.engine,
        ExecutionEngine::GitCli {
            reason: FallbackReason::SubmodulesPresent
        }
    );
    fs::remove_file(main_repo.join(".gitmodules")).unwrap();

    // 3. Sparse-checkout (`core.sparseCheckout=true`) -> automatic CLI fallback.
    git(&main_repo, &["config", "core.sparseCheckout", "true"]);
    let sparse_status = service
        .status_with_numstat(&main_repo, StatusOptions::default(), Priority::Interactive)
        .await
        .unwrap();
    assert_eq!(
        sparse_status.engine,
        ExecutionEngine::GitCli {
            reason: FallbackReason::SparseCheckoutEnabled
        }
    );
    git(&main_repo, &["config", "--unset", "core.sparseCheckout"]);

    // 4. `textconv` / filter in `.gitattributes` -> automatic CLI fallback.
    fs::write(main_repo.join(".gitattributes"), "*.pdf diff=pdf\n").unwrap();
    let attr_status = service
        .status_with_numstat(&main_repo, StatusOptions::default(), Priority::Interactive)
        .await
        .unwrap();
    assert_eq!(
        attr_status.engine,
        ExecutionEngine::GitCli {
            reason: FallbackReason::TextconvOrFilterConfigured
        }
    );
    fs::remove_file(main_repo.join(".gitattributes")).unwrap();

    // 5. Clean repo back on gix hot path.
    let gix_status = service
        .status_with_numstat(&main_repo, StatusOptions::default(), Priority::Interactive)
        .await
        .unwrap();
    assert_eq!(gix_status.engine, ExecutionEngine::Gix);
}

#[tokio::test]
async fn detached_head_and_unborn_repo_parity() {
    let (_tmp, _origin, main_repo) = init_repo_with_origin();
    let service = GitService::default();

    // Detached HEAD
    let sha = git(&main_repo, &["rev-parse", "HEAD"]);
    git(&main_repo, &["checkout", "--detach", &sha]);
    let gix_det = service
        .head_and_branch(&main_repo, Priority::Interactive, None, Some(GitMode::Auto))
        .await
        .unwrap();
    let cli_det = service
        .head_and_branch(&main_repo, Priority::Interactive, None, Some(GitMode::CliOnly))
        .await
        .unwrap();
    assert_eq!(gix_det.engine, ExecutionEngine::Gix);
    assert!(gix_det.is_detached);
    assert_eq!(gix_det.parity_key(), cli_det.parity_key());

    // Unborn repo (no commits yet)
    let unborn_dir = _tmp.path().join("unborn");
    fs::create_dir_all(&unborn_dir).unwrap();
    git(&unborn_dir, &["init", "-b", "main"]);
    let gix_unborn = service
        .head_and_branch(&unborn_dir, Priority::Interactive, None, Some(GitMode::Auto))
        .await
        .unwrap();
    let cli_unborn = service
        .head_and_branch(&unborn_dir, Priority::Interactive, None, Some(GitMode::CliOnly))
        .await
        .unwrap();
    assert_eq!(gix_unborn.engine, ExecutionEngine::Gix);
    assert!(gix_unborn.is_unborn);
    assert_eq!(gix_unborn.parity_key(), cli_unborn.parity_key());
}
