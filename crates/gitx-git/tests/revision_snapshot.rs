use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::path::Path;
use std::process::Command;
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
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

#[tokio::test]
async fn directory_preview_and_restore_use_one_snapshot_after_the_branch_moves() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    std::fs::create_dir(cwd.join("nested")).unwrap();
    std::fs::write(cwd.join("nested/file.txt"), "original snapshot\n").unwrap();
    git(cwd, &["add", "."]);
    git(cwd, &["commit", "-m", "first snapshot"]);
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let snapshot = runner.resolve_revision(cwd, "HEAD", &cancel).await.unwrap();
    let before = runner
        .tree_list(cwd, &snapshot, "nested", &cancel)
        .await
        .unwrap();
    std::fs::write(cwd.join("nested/file.txt"), "new head\n").unwrap();
    std::fs::write(cwd.join("nested/added.txt"), "added later\n").unwrap();
    git(cwd, &["add", "."]);
    git(cwd, &["commit", "-m", "move head"]);
    let head = git(cwd, &["rev-parse", "HEAD"]);
    assert_ne!(snapshot, head);
    let entries = runner
        .tree_list(cwd, &snapshot, "nested", &cancel)
        .await
        .unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].sha, before[0].sha);
    assert_eq!(
        runner
            .tree_list(cwd, "HEAD", "nested", &cancel)
            .await
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        runner
            .blob_read(cwd, &snapshot, "nested/file.txt", &cancel)
            .await
            .unwrap()
            .text
            .as_deref(),
        Some("original snapshot\n")
    );
    assert_eq!(
        runner
            .blob_read(cwd, "HEAD", "nested/file.txt", &cancel)
            .await
            .unwrap()
            .text
            .as_deref(),
        Some("new head\n")
    );
    std::fs::write(cwd.join("nested/file.txt"), "local edits\n").unwrap();
    runner
        .checkout_path_from_rev(cwd, &snapshot, "nested/file.txt", &cancel)
        .await
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(cwd.join("nested/file.txt")).unwrap(),
        "original snapshot\n"
    );
    assert_eq!(git(cwd, &["show", ":nested/file.txt"]), "original snapshot");
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]), head);
    assert_eq!(
        std::fs::read_to_string(cwd.join("nested/added.txt")).unwrap(),
        "added later\n"
    );
    assert_eq!(
        runner.resolve_revision(cwd, "HEAD", &cancel).await.unwrap(),
        head
    );
}

#[tokio::test]
async fn peels_annotated_tags_and_preserves_treeish_inputs() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let head = git(cwd, &["rev-parse", "HEAD"]);
    git(cwd, &["tag", "-a", "snapshot-tag", "-m", "tag"]);
    for input in [
        "HEAD",
        "snapshot-tag",
        "refs/tags/snapshot-tag",
        &head[..10],
        &head,
    ] {
        assert_eq!(
            runner.resolve_revision(cwd, input, &cancel).await.unwrap(),
            head
        );
    }
    let tree = git(cwd, &["rev-parse", "HEAD^{tree}"]);
    for input in ["HEAD^{tree}", "snapshot-tag^{tree}", &tree] {
        let pinned = runner.resolve_revision(cwd, input, &cancel).await.unwrap();
        assert_eq!(pinned, tree);
        assert!(!runner
            .tree_list(cwd, &pinned, "", &cancel)
            .await
            .unwrap()
            .is_empty());
    }
}

#[tokio::test]
async fn keeps_a_tag_snapshot_when_the_tag_is_replaced() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    git(cwd, &["tag", "-a", "moving", "-m", "first"]);
    let first = runner
        .resolve_revision(cwd, "moving", &cancel)
        .await
        .unwrap();
    git(cwd, &["commit", "--allow-empty", "-m", "later"]);
    git(cwd, &["tag", "-f", "-a", "moving", "-m", "second"]);
    let second = runner
        .resolve_revision(cwd, "moving", &cancel)
        .await
        .unwrap();
    assert_ne!(first, second);
    assert_eq!(
        runner.resolve_revision(cwd, &first, &cancel).await.unwrap(),
        first
    );
}

#[tokio::test]
async fn rejects_missing_ranges_and_option_like_inputs_without_side_effects() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let before = git(cwd, &["show-ref"]);
    for input in [
        "missing-revision",
        "HEAD~999",
        "HEAD..HEAD",
        "HEAD HEAD",
        "--all",
        "--help",
        "--output=unexpected",
    ] {
        assert!(
            runner.resolve_revision(cwd, input, &cancel).await.is_err(),
            "{input}"
        );
    }
    assert_eq!(git(cwd, &["show-ref"]), before);
    assert!(!cwd.join("unexpected").exists());
}

#[tokio::test]
async fn resolution_failures_in_empty_or_non_repository_directories_are_reported() {
    let dir = tempfile::tempdir().unwrap();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    assert!(runner
        .resolve_revision(dir.path(), "HEAD", &cancel)
        .await
        .is_err());
    git(dir.path(), &["init"]);
    assert!(runner
        .resolve_revision(dir.path(), "HEAD", &cancel)
        .await
        .is_err());
}

#[tokio::test]
async fn supports_full_sha256_object_ids() {
    let dir = tempfile::tempdir().unwrap();
    let cwd = dir.path();
    git(cwd, &["init", "--object-format=sha256"]);
    git(
        cwd,
        &[
            "-c",
            "user.name=QA",
            "-c",
            "user.email=qa@example.invalid",
            "commit",
            "--allow-empty",
            "-m",
            "sha256",
        ],
    );
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let sha = runner.resolve_revision(cwd, "HEAD", &cancel).await.unwrap();
    assert_eq!(sha.len(), 64);
    assert_eq!(sha, git(cwd, &["rev-parse", "HEAD"]));
    assert!(runner
        .tree_list(cwd, &sha, "", &cancel)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn restoring_one_file_preserves_neighbours_index_and_worktree() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let selected = "file[1].txt";
    let neighbour = "file1.txt";
    git(cwd, &["config", "core.autocrlf", "false"]);
    for path in [selected, neighbour] {
        std::fs::write(cwd.join(path), "committed").unwrap();
    }
    git(cwd, &["add", "."]);
    git(cwd, &["commit", "-m", "base"]);
    for path in [selected, neighbour] {
        std::fs::write(cwd.join(path), "staged edits").unwrap();
    }
    git(cwd, &["add", "."]);
    for path in [selected, neighbour] {
        std::fs::write(cwd.join(path), "working edits").unwrap();
    }
    GitRunner::new("git")
        .checkout_path_from_rev(cwd, "HEAD", selected, &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(git(cwd, &["show", ":file[1].txt"]), "committed");
    assert_eq!(std::fs::read(cwd.join(selected)).unwrap(), b"committed");
    assert_eq!(git(cwd, &["show", ":file1.txt"]), "staged edits");
    assert_eq!(
        std::fs::read(cwd.join(neighbour)).unwrap(),
        b"working edits"
    );
}
