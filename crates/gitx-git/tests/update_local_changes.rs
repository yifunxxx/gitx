use gitx_core::{ErrorCode, UpdateMethod};
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use tokio_util::sync::CancellationToken;

fn git(cwd: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .current_dir(cwd)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout)
        .unwrap()
        .trim_end()
        .to_string()
}
fn peer(cwd: &Path) -> PathBuf {
    let path = cwd.parent().unwrap().join("peer");
    git(
        cwd,
        &[
            "clone",
            "--",
            &git(cwd, &["remote", "get-url", "origin"]),
            path.to_str().unwrap(),
        ],
    );
    git(&path, &["config", "core.autocrlf", "false"]);
    git(&path, &["config", "user.name", "QA"]);
    git(&path, &["config", "user.email", "qa@example.invalid"]);
    path
}
fn commit(cwd: &Path, file: &str, text: &str) {
    fs::write(cwd.join(file), text).unwrap();
    git(cwd, &["add", "--", file]);
    git(cwd, &["commit", "-m", "change"]);
}

#[tokio::test]
async fn updates_preserve_partial_staging_untracked_bytes_and_existing_stash() {
    for method in [
        UpdateMethod::Merge,
        UpdateMethod::Rebase,
        UpdateMethod::Reset,
    ] {
        let repo = FixtureBuilder::new().build("with-remote").unwrap();
        let cwd = repo.path();
        git(cwd, &["config", "core.autocrlf", "false"]);
        fs::write(cwd.join("README.md"), "old stash\n").unwrap();
        git(cwd, &["stash", "push", "-m", "user saved work"]);
        let previous = git(cwd, &["rev-parse", "refs/stash"]);
        let other = peer(cwd);
        commit(&other, "remote.txt", "incoming\n");
        git(&other, &["push"]);
        fs::write(cwd.join("README.md"), "staged\n").unwrap();
        git(cwd, &["add", "README.md"]);
        fs::write(cwd.join("README.md"), "staged and unstaged\n").unwrap();
        fs::write(cwd.join("本地.bin"), [0, 255, 14, 0]).unwrap();
        let index = git(cwd, &["diff", "--cached", "--binary"]);
        let work = git(cwd, &["diff", "--binary"]);
        let result = GitRunner::new("git")
            .update_project_run(cwd, method, &CancellationToken::new())
            .await
            .unwrap();
        assert_ne!(result.old_head, result.new_head);
        assert_eq!(
            fs::read_to_string(cwd.join("remote.txt")).unwrap(),
            "incoming\n"
        );
        assert_eq!(fs::read(cwd.join("本地.bin")).unwrap(), [0, 255, 14, 0]);
        assert_eq!(git(cwd, &["diff", "--cached", "--binary"]), index);
        assert_eq!(git(cwd, &["diff", "--binary"]), work);
        assert_eq!(git(cwd, &["stash", "list", "--format=%H"]), previous);
    }
}

#[tokio::test]
async fn clean_update_never_applies_an_existing_stash() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    fs::write(cwd.join("README.md"), "keep saved\n").unwrap();
    git(cwd, &["stash", "push", "-m", "user saved work"]);
    let previous = git(cwd, &["rev-parse", "refs/stash"]);
    GitRunner::new("git")
        .update_project_run(cwd, UpdateMethod::Rebase, &CancellationToken::new())
        .await
        .unwrap();
    assert!(git(cwd, &["status", "--porcelain"]).is_empty());
    assert_eq!(git(cwd, &["rev-parse", "refs/stash"]), previous);
}

#[tokio::test]
async fn nonoverlapping_edits_in_one_file_are_merged_and_restored() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    let base = (0..30).map(|i| format!("line {i}\n")).collect::<String>();
    commit(cwd, "README.md", &base);
    git(cwd, &["push"]);
    let other = peer(cwd);
    commit(&other, "README.md", &base.replace("line 1\n", "remote\n"));
    git(&other, &["push"]);
    fs::write(cwd.join("README.md"), base.replace("line 28\n", "local\n")).unwrap();
    GitRunner::new("git")
        .update_project_run(cwd, UpdateMethod::Rebase, &CancellationToken::new())
        .await
        .unwrap();
    let text = fs::read_to_string(cwd.join("README.md")).unwrap();
    assert!(text.contains("remote\n") && text.contains("local\n"));
    assert!(git(cwd, &["stash", "list"]).is_empty());
}

#[tokio::test]
async fn restore_conflict_keeps_exact_saved_copy_and_remote_commit() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    let other = peer(cwd);
    commit(&other, "README.md", "remote\n");
    git(&other, &["push"]);
    fs::write(cwd.join("README.md"), "local\n").unwrap();
    git(cwd, &["add", "README.md"]);
    let runner = GitRunner::new("git");
    let token = CancellationToken::new();
    let error = runner
        .update_project_run(cwd, UpdateMethod::Rebase, &token)
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::MergeConflict);
    let saved = runner.stash_list(cwd, &token).await.unwrap();
    assert_eq!(saved.len(), 1);
    assert!(error.message.contains(&saved[0].sha));
    assert_eq!(
        git(cwd, &["show", &format!("{}:README.md", saved[0].sha)]),
        "local"
    );
    assert_eq!(
        git(cwd, &["rev-parse", "HEAD"]),
        git(&other, &["rev-parse", "HEAD"])
    );
    assert!(!git(cwd, &["ls-files", "-u"]).is_empty());
}

#[tokio::test]
async fn resolving_restore_conflicts_drops_the_update_project_stash() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    let other = peer(cwd);
    commit(&other, "README.md", "remote\n");
    git(&other, &["push"]);
    fs::write(cwd.join("README.md"), "local\n").unwrap();
    let runner = GitRunner::new("git");
    let token = CancellationToken::new();
    assert!(runner
        .update_project_run(cwd, UpdateMethod::Rebase, &token)
        .await
        .is_err());
    assert_eq!(runner.stash_list(cwd, &token).await.unwrap().len(), 1);
    // Finish the restore the way the Conflicts UI does: take one side and clear
    // unmerged entries, then refresh repo op state (drops the managed stash).
    git(cwd, &["checkout", "--ours", "--", "README.md"]);
    git(cwd, &["add", "--", "README.md"]);
    assert!(git(cwd, &["ls-files", "-u"]).is_empty());
    runner.repo_op_state(cwd, &token).await.unwrap();
    assert!(runner.stash_list(cwd, &token).await.unwrap().is_empty());
    assert!(!cwd.join(".git/gitx/update-project-stash.json").exists());
}

#[tokio::test]
async fn untracked_collision_keeps_local_bytes_and_can_retry() {
    for method in [
        UpdateMethod::Merge,
        UpdateMethod::Rebase,
        UpdateMethod::Reset,
    ] {
        let repo = FixtureBuilder::new().build("with-remote").unwrap();
        let cwd = repo.path();
        git(cwd, &["config", "core.autocrlf", "false"]);
        let old = git(cwd, &["rev-parse", "HEAD"]);
        let other = peer(cwd);
        commit(&other, "new.txt", "remote\n");
        git(&other, &["push"]);
        fs::write(cwd.join("new.txt"), "local untracked\n").unwrap();
        fs::write(cwd.join("README.md"), "staged draft\n").unwrap();
        git(cwd, &["add", "README.md"]);
        let runner = GitRunner::new("git");
        let token = CancellationToken::new();
        assert!(runner
            .update_project_run(cwd, method, &token)
            .await
            .is_err());
        assert_eq!(git(cwd, &["rev-parse", "HEAD"]), old);
        assert_eq!(
            fs::read_to_string(cwd.join("new.txt")).unwrap(),
            "local untracked\n"
        );
        assert_eq!(git(cwd, &["show", ":README.md"]), "staged draft");
        assert!(runner.stash_list(cwd, &token).await.unwrap().is_empty());
        fs::rename(cwd.join("new.txt"), cwd.join("my-draft.txt")).unwrap();
        runner
            .update_project_run(cwd, method, &token)
            .await
            .unwrap();
        assert_eq!(git(cwd, &["show", "HEAD:new.txt"]), "remote");
        assert_eq!(git(cwd, &["show", ":README.md"]), "staged draft");
    }
}

#[tokio::test]
async fn generated_untracked_config_stays_in_place_during_update() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    let other = peer(cwd);
    commit(&other, "incoming.txt", "remote\n");
    git(&other, &["push"]);
    fs::create_dir(cwd.join(".openidea")).unwrap();
    fs::write(cwd.join(".openidea/.gitignore"), "original\n").unwrap();
    fs::write(cwd.join(".git/hooks/post-merge"), "#!/bin/sh\nmkdir -p .openidea\nif ! test -e .openidea/.gitignore; then echo recreated > .openidea/.gitignore; fi\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            cwd.join(".git/hooks/post-merge"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
    }
    fs::write(cwd.join("README.md"), "staged\n").unwrap();
    git(cwd, &["add", "README.md"]);
    let runner = GitRunner::new("git");
    let token = CancellationToken::new();
    runner
        .update_project_run(cwd, UpdateMethod::Merge, &token)
        .await
        .unwrap();
    assert_eq!(
        fs::read_to_string(cwd.join(".openidea/.gitignore")).unwrap(),
        "original\n"
    );
    assert_eq!(git(cwd, &["show", ":README.md"]), "staged");
    assert!(runner.stash_list(cwd, &token).await.unwrap().is_empty());
}

#[tokio::test]
async fn restores_staged_edit_when_adjacent_upstream_edit_invalidates_patch_context() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    let base = (0..30).map(|i| format!("line {i}\n")).collect::<String>();
    commit(cwd, "README.md", &base);
    git(cwd, &["push"]);
    let other = peer(cwd);
    // Two lines apart: changes do not overlap, but the staged patch's context no longer matches.
    let remote = base.replace("line 3\n", "upstream\n");
    commit(&other, "README.md", &remote);
    git(&other, &["push"]);
    let staged = base.replace("line 5\n", "staged edit\n");
    fs::write(cwd.join("README.md"), &staged).unwrap();
    git(cwd, &["add", "README.md"]);
    fs::write(
        cwd.join("README.md"),
        staged.replace("line 20\n", "unstaged edit\n"),
    )
    .unwrap();
    let runner = GitRunner::new("git");
    let token = CancellationToken::new();
    runner
        .update_project_run(cwd, UpdateMethod::Rebase, &token)
        .await
        .unwrap();
    assert_eq!(
        git(cwd, &["show", ":README.md"]),
        remote.replace("line 5\n", "staged edit\n").trim_end()
    );
    assert_eq!(
        fs::read_to_string(cwd.join("README.md")).unwrap(),
        remote
            .replace("line 5\n", "staged edit\n")
            .replace("line 20\n", "unstaged edit\n")
    );
    assert!(runner.stash_list(cwd, &token).await.unwrap().is_empty());
}

#[tokio::test]
async fn rebase_conflict_defers_restoration_until_after_abort() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    let other = peer(cwd);
    commit(&other, "README.md", "remote\n");
    git(&other, &["push"]);
    commit(cwd, "README.md", "local commit\n");
    fs::write(cwd.join("draft.txt"), "untracked draft\n").unwrap();
    fs::write(cwd.join("staged.txt"), "staged draft\n").unwrap();
    git(cwd, &["add", "staged.txt"]);
    let runner = GitRunner::new("git");
    let token = CancellationToken::new();
    let error = runner
        .update_project_run(cwd, UpdateMethod::Rebase, &token)
        .await
        .unwrap_err();
    let saved = runner.stash_list(cwd, &token).await.unwrap();
    assert_eq!(saved.len(), 1);
    assert!(error.message.contains(&saved[0].sha));
    assert_eq!(
        fs::read_to_string(cwd.join("draft.txt")).unwrap(),
        "untracked draft\n"
    );
    assert!(!git(cwd, &["ls-files", "-u"]).is_empty());
    git(cwd, &["rebase", "--abort"]);
    runner
        .stash_apply(cwd, &saved[0].sha, true, &token)
        .await
        .unwrap();
    assert_eq!(git(cwd, &["show", ":staged.txt"]), "staged draft");
    assert_eq!(
        fs::read_to_string(cwd.join("draft.txt")).unwrap(),
        "untracked draft\n"
    );
}

#[tokio::test]
async fn fetch_failure_and_precancellation_leave_local_files_untouched() {
    let repo = FixtureBuilder::new().build("with-remote").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    fs::write(cwd.join("README.md"), "local\n").unwrap();
    git(
        cwd,
        &["remote", "set-url", "origin", "missing-local-remote"],
    );
    let runner = GitRunner::new("git");
    let token = CancellationToken::new();
    assert!(runner
        .update_project_run(cwd, UpdateMethod::Rebase, &token)
        .await
        .is_err());
    assert_eq!(
        fs::read_to_string(cwd.join("README.md")).unwrap(),
        "local\n"
    );
    assert!(git(cwd, &["stash", "list"]).is_empty());
    token.cancel();
    let err = runner
        .update_project_run(cwd, UpdateMethod::Rebase, &token)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Cancelled);
    assert_eq!(
        fs::read_to_string(cwd.join("README.md")).unwrap(),
        "local\n"
    );
}

#[tokio::test]
async fn paused_update_restores_only_its_snapshot_after_completion_or_abort() {
    for (method, abort) in [
        (UpdateMethod::Merge, false),
        (UpdateMethod::Rebase, false),
        (UpdateMethod::Merge, true),
        (UpdateMethod::Rebase, true),
    ] {
        let repo = FixtureBuilder::new().build("with-remote").unwrap();
        let cwd = repo.path();
        git(cwd, &["config", "core.autocrlf", "false"]);
        commit(cwd, "notes", "clean\n");
        git(cwd, &["push"]);
        let other = peer(cwd);
        commit(&other, "README.md", "incoming\n");
        git(&other, &["push"]);
        commit(cwd, "README.md", "local commit\n");
        fs::write(cwd.join("notes"), "personal").unwrap();
        let personal_copy = git(cwd, &["stash", "create"]);
        fs::write(cwd.join("notes"), "staged\n").unwrap();
        git(cwd, &["add", "notes"]);
        fs::write(cwd.join("notes"), "draft\n").unwrap();
        let runner = GitRunner::new("git");
        let token = CancellationToken::new();
        let error = runner
            .update_project_run(cwd, method, &token)
            .await
            .unwrap_err();
        assert_eq!(error.args.unwrap()["updatePaused"], true);
        assert!(!git(cwd, &["ls-files", "-u"]).is_empty());

        // Place a different user-created stash above the managed one.
        git(cwd, &["stash", "store", "-m", "personal", &personal_copy]);
        let personal = git(cwd, &["rev-parse", "refs/stash"]);
        if !abort {
            runner
                .conflict_save_result(cwd, "README.md", "resolved\n", &token)
                .await
                .unwrap();
            runner.repo_op_state(cwd, &token).await.unwrap();
            assert_eq!(git(cwd, &["show", ":notes"]), "clean");
        }
        match (method, abort) {
            (UpdateMethod::Merge, false) => runner.merge_commit(cwd, None, &token).await.unwrap(),
            (UpdateMethod::Merge, true) => runner.merge_abort(cwd, &token).await.unwrap(),
            (UpdateMethod::Rebase, false) => runner.rebase_continue(cwd, &token).await.unwrap(),
            (UpdateMethod::Rebase, true) => runner.rebase_abort(cwd, &token).await.unwrap(),
            _ => unreachable!(),
        };
        assert_eq!(git(cwd, &["show", "HEAD:notes"]), "clean");
        assert_eq!(git(cwd, &["show", ":notes"]), "staged");
        assert_eq!(fs::read_to_string(cwd.join("notes")).unwrap(), "draft\n");
        assert_eq!(git(cwd, &["stash", "list", "--format=%H"]), personal);
        assert!(!cwd.join(".git/gitx/update-project-stash.json").exists());
    }
}
