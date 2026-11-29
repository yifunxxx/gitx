use gitx_core::ErrorCode;
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio_util::sync::CancellationToken;

fn git(path: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(path)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout)
        .unwrap()
        .trim_end()
        .to_owned()
}

async fn remove(
    runner: &GitRunner,
    path: &Path,
    kind: &str,
    name: &str,
) -> Result<String, gitx_core::AppError> {
    if kind == "branch" {
        runner
            .branch_delete(path, name, true, &CancellationToken::new())
            .await
    } else {
        runner
            .tag_delete(path, name, &CancellationToken::new())
            .await
    }
}

fn namespace(kind: &str) -> &str {
    if kind == "branch" {
        "heads"
    } else {
        "tags"
    }
}

async fn backup_failure_preserves_source(kind: &str) {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    git(path, &[kind, "topic", "HEAD~1"]);
    let sha = git(
        path,
        &["rev-parse", &format!("refs/{}/topic", namespace(kind))],
    );
    // A real reference occupying this namespace makes every child backup fail.
    git(path, &["update-ref", "refs/gitx/backup", "HEAD"]);
    let refs = git(path, &["show-ref"]);
    fs::write(path.join("a.txt"), "staged local\n").unwrap();
    git(path, &["add", "a.txt"]);
    fs::write(path.join("a.txt"), "unstaged local\n").unwrap();
    let index = git(path, &["write-tree"]);
    let status = git(path, &["status", "--porcelain"]);
    let result = remove(&GitRunner::new("git"), path, kind, "topic").await;
    assert!(
        result.is_err(),
        "failed backup must stop {kind} deletion, got {result:?}"
    );
    assert_eq!(git(path, &["show-ref"]), refs);
    assert_eq!(
        git(
            path,
            &["rev-parse", &format!("refs/{}/topic", namespace(kind))]
        ),
        sha
    );
    assert_eq!(git(path, &["write-tree"]), index);
    assert_eq!(git(path, &["status", "--porcelain"]), status);
    assert_eq!(fs::read(path.join("a.txt")).unwrap(), b"unstaged local\n");
}

#[tokio::test]
async fn branch_is_preserved_when_backup_is_unavailable() {
    backup_failure_preserves_source("branch").await;
}
#[tokio::test]
async fn tag_is_preserved_when_backup_is_unavailable() {
    backup_failure_preserves_source("tag").await;
}

async fn existing_backups_survive(kind: &str, symbolic: bool) {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let head = git(path, &["rev-parse", "HEAD"]);
    let old = git(path, &["rev-parse", "HEAD~1"]);
    git(path, &[kind, "feature/a", &old]);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    // Cover the complete call deadline, without relying on two operations landing
    // in the same clock tick. These represent pre-existing feature-a backups.
    let names: Vec<_> = (stamp.saturating_sub(2)..=stamp + 90)
        .map(|s| format!("refs/gitx/backup/{kind}-feature-a-{s}"))
        .collect();
    if symbolic {
        let dir = path.join(".git/refs/gitx/backup");
        fs::create_dir_all(&dir).unwrap();
        for name in &names {
            fs::write(path.join(".git").join(name), "ref: refs/heads/main\n").unwrap();
        }
    } else {
        let mut child = Command::new("git")
            .current_dir(path)
            .args(["update-ref", "--stdin"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let commands: String = names
            .iter()
            .map(|name| format!("create {name} {head}\n"))
            .collect();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(commands.as_bytes())
            .unwrap();
        assert!(child.wait().unwrap().success());
    }
    let before = git(
        path,
        &[
            "for-each-ref",
            "--format=%(refname) %(objectname) %(symref)",
            "refs/gitx/backup",
        ],
    );
    let result = remove(&GitRunner::new("git"), path, kind, "feature/a")
        .await
        .unwrap();
    assert_eq!(result, old);
    assert_eq!(
        git(path, &["rev-parse", "HEAD"]),
        head,
        "backup must not follow a symbolic ref into main"
    );
    let after = git(
        path,
        &[
            "for-each-ref",
            "--format=%(refname) %(objectname) %(symref)",
            "refs/gitx/backup",
        ],
    );
    for entry in before.lines() {
        assert!(
            after.lines().any(|line| line == entry),
            "overwritten backup: {entry}"
        );
    }
    assert_eq!(after.lines().count(), before.lines().count() + 1);
    assert!(after.lines().any(|line| line.contains(&old)));
}

#[tokio::test]
async fn branch_deletion_preserves_existing_restore_points() {
    existing_backups_survive("branch", false).await;
}
#[tokio::test]
async fn tag_deletion_preserves_existing_restore_points() {
    existing_backups_survive("tag", false).await;
}
#[tokio::test]
async fn branch_backup_cannot_follow_a_symbolic_ref_into_main() {
    existing_backups_survive("branch", true).await;
}
#[tokio::test]
async fn tag_backup_cannot_follow_a_symbolic_ref_into_main() {
    existing_backups_survive("tag", true).await;
}

#[tokio::test]
async fn branch_deletion_keeps_git_checked_out_and_unmerged_protection() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let head = git(path, &["rev-parse", "HEAD"]);
    assert!(runner
        .branch_delete(path, "main", true, &cancel)
        .await
        .is_err());
    git(path, &["checkout", "-b", "unmerged"]);
    git(path, &["commit", "--allow-empty", "-m", "unmerged"]);
    let unmerged = git(path, &["rev-parse", "HEAD"]);
    git(path, &["checkout", "main"]);
    let error = runner
        .branch_delete(path, "unmerged", false, &cancel)
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::BranchNotFullyMerged);
    assert_eq!(git(path, &["rev-parse", "refs/heads/unmerged"]), unmerged);
    assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
    assert!(git(path, &["status", "--porcelain"]).is_empty());
}

#[tokio::test]
async fn annotated_tag_backup_retains_the_tag_object_and_message() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["tag", "-a", "release/中文", "-m", "annotation"]);
    let tag = git(path, &["rev-parse", "refs/tags/release/中文"]);
    let result = GitRunner::new("git")
        .tag_delete(path, "release/中文", &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(result, tag);
    let backups = git(
        path,
        &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"],
    );
    assert!(backups.lines().any(|line| line == tag));
    assert_eq!(git(path, &["cat-file", "-t", &tag]), "tag");
    assert!(git(path, &["cat-file", "-p", &tag]).ends_with("annotation"));
}

fn write_hook(path: &Path, body: &str) {
    let hook = path.join(".git/hooks/reference-transaction");
    fs::write(&hook, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
}

async fn backup_precedes_delete(kind: &str) {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &[kind, "topic"]);
    let source = format!("refs/{}/topic", namespace(kind));
    let sha = git(path, &["rev-parse", &source]);
    let script = format!(
        "#!/bin/sh\n[ \"$1\" = prepared ] || exit 0\nwhile read old new ref; do\n if [ \"$ref\" = \"{source}\" ]; then\n  found=0\n  for saved in $(git for-each-ref --format='%(objectname)' refs/gitx/backup); do\n   [ \"$saved\" != \"{sha}\" ] || found=1\n  done\n  [ \"$found\" = 1 ] || exit 1\n fi\ndone\nexit 0\n"
    );
    write_hook(path, &script);
    assert_eq!(
        remove(&GitRunner::new("git"), path, kind, "topic")
            .await
            .unwrap(),
        sha
    );
    assert!(!Command::new("git")
        .current_dir(path)
        .args(["show-ref", "--verify", "--quiet", &source])
        .status()
        .unwrap()
        .success());
}

#[tokio::test]
async fn branch_backup_is_committed_before_git_deletes_the_source() {
    backup_precedes_delete("branch").await;
}

#[tokio::test]
async fn tag_backup_is_committed_before_git_deletes_the_source() {
    backup_precedes_delete("tag").await;
}

#[tokio::test]
async fn branch_in_another_worktree_stays_protected() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    let parent = tempfile::tempdir().unwrap();
    let linked = parent.path().join("linked");
    git(
        path,
        &["worktree", "add", "-b", "linked", linked.to_str().unwrap()],
    );
    let refs = git(path, &["show-ref", "--heads"]);
    let result = GitRunner::new("git")
        .branch_delete(path, "linked", true, &CancellationToken::new())
        .await;
    assert!(result.is_err());
    assert_eq!(git(path, &["show-ref", "--heads"]), refs);
    assert_eq!(git(&linked, &["symbolic-ref", "HEAD"]), "refs/heads/linked");
    assert!(git(&linked, &["status", "--porcelain"]).is_empty());
}
