use gitx_core::IgnoreWhitespace;
use gitx_git::GitRunner;
use gitx_testkit::{FixtureBuilder, FixtureRepo};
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
    String::from_utf8(out.stdout).unwrap().trim().into()
}

fn fixture() -> FixtureRepo {
    let repo = FixtureBuilder::new().build("empty").unwrap();
    git(repo.path(), &["config", "core.autocrlf", "false"]);
    for name in ["removed.txt", "modified.txt", "rename old [中文].txt"] {
        std::fs::write(repo.path().join(name), format!("original {name}\n")).unwrap();
    }
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-m", "base"]);
    std::fs::remove_file(repo.path().join("removed.txt")).unwrap();
    std::fs::write(repo.path().join("modified.txt"), "changed\n").unwrap();
    std::fs::rename(
        repo.path().join("rename old [中文].txt"),
        repo.path().join("rename new [中文].txt"),
    )
    .unwrap();
    std::fs::write(repo.path().join("added.txt"), "new\n").unwrap();
    git(repo.path(), &["add", "-A"]);
    std::fs::write(repo.path().join("untracked.txt"), "untracked\n").unwrap();
    repo
}

#[tokio::test]
async fn reversed_worktree_preserves_add_delete_modify_and_rename_semantics() {
    let repo = fixture();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    for local in ["WORKTREE", "worktree"] {
        let before = git(repo.path(), &["status", "--porcelain=v1"]);
        let files = runner
            .diff_refs_name_status(repo.path(), local, "HEAD", &cancel)
            .await
            .unwrap();
        assert_eq!(files.len(), 4);
        for (path, status) in [
            ("added.txt", "D"),
            ("removed.txt", "A"),
            ("modified.txt", "M"),
        ] {
            assert_eq!(
                files.iter().find(|f| f.path == path).unwrap().status,
                status
            );
        }
        let renamed = files
            .iter()
            .find(|f| f.path == "rename old [中文].txt")
            .unwrap();
        assert_eq!(renamed.status, "R");
        assert_eq!(renamed.orig_path.as_deref(), Some("rename new [中文].txt"));
        assert_eq!(git(repo.path(), &["status", "--porcelain=v1"]), before);
    }
}

#[tokio::test]
async fn worktree_and_empty_tree_support_both_directions() {
    let repo = fixture();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let added = runner
        .diff_refs_name_status(repo.path(), "EMPTY", "WORKTREE", &cancel)
        .await
        .unwrap();
    let removed = runner
        .diff_refs_name_status(repo.path(), "WORKTREE", "EMPTY", &cancel)
        .await
        .unwrap();
    assert_eq!(added.len(), 3);
    assert_eq!(
        added.iter().map(|f| &f.path).collect::<Vec<_>>(),
        removed.iter().map(|f| &f.path).collect::<Vec<_>>()
    );
    assert!(added.iter().all(|f| f.status == "A"));
    assert!(removed.iter().all(|f| f.status == "D"));
}

#[tokio::test]
async fn identical_worktree_endpoints_have_no_changes() {
    let repo = fixture();
    let runner = GitRunner::new("git");
    for right in ["WORKTREE", "worktree", ""] {
        assert!(runner
            .diff_refs_name_status(repo.path(), "WORKTREE", right, &CancellationToken::new())
            .await
            .unwrap()
            .is_empty());
    }
}

#[tokio::test]
async fn comparison_revisions_are_not_ambiguous_with_working_tree_paths() {
    let repo = fixture();
    std::fs::write(repo.path().join("main"), "same name as branch\n").unwrap();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let forward = runner
        .diff_refs_name_status(repo.path(), "main", "WORKTREE", &cancel)
        .await
        .unwrap();
    assert_eq!(forward.len(), 4);
    assert_eq!(
        runner
            .diff_refs_name_status(repo.path(), "WORKTREE", "main", &cancel)
            .await
            .unwrap()
            .len(),
        4
    );
}

#[tokio::test]
async fn reversed_worktree_combined_diff_reads_the_matching_sides() {
    let repo = fixture();
    let runner = GitRunner::new("git");
    let diff = runner
        .combined_diff(
            repo.path(),
            "HEAD",
            "WORKTREE",
            IgnoreWhitespace::None,
            50,
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    assert_eq!((&*diff.left, &*diff.right), ("HEAD", "WORKTREE"));
    assert_eq!(diff.files.len(), 4);
    let deleted = diff.files.iter().find(|f| f.path == "added.txt").unwrap();
    assert_eq!(deleted.status, "D");
    assert!(deleted
        .hunks
        .iter()
        .flat_map(|h| &h.lines)
        .any(|l| l == "-new"));
    let added = diff.files.iter().find(|f| f.path == "removed.txt").unwrap();
    assert_eq!(added.status, "A");
    assert!(added
        .hunks
        .iter()
        .flat_map(|h| &h.lines)
        .any(|l| l == "+original removed.txt"));
    let renamed = diff
        .files
        .iter()
        .find(|f| f.path == "rename old [中文].txt")
        .unwrap();
    assert_eq!(renamed.orig_path.as_deref(), Some("rename new [中文].txt"));
    assert!(renamed.hunks.is_empty());
}
