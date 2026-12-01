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
    let before = backup_refs(path);
    let result = remove(&GitRunner::new("git"), path, kind, "feature/a")
        .await
        .unwrap();
    assert_eq!(result, old);
    assert_eq!(
        git(path, &["rev-parse", "HEAD"]),
        head,
        "backup must not follow a symbolic ref into main"
    );
    let after = backup_refs(path);
    for entry in &before {
        assert!(after.contains(entry), "overwritten backup: {entry:?}");
    }
    assert_eq!(after.len(), before.len() + 1);
    assert!(after.iter().any(|line| line.contains(&old)));
}

fn backup_refs(path: &Path) -> Vec<String> {
    // Terminate the empty symref field explicitly so git()'s trim_end cannot
    // change a ref's snapshot when newly added refs change its sort position.
    git(
        path,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(symref)%00",
            "refs/gitx/backup",
        ],
    )
    .lines()
    .map(str::to_owned)
    .collect()
}

#[test]
fn backup_snapshot_preserves_entries_when_new_ref_sorts_before_or_after() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["update-ref", "refs/gitx/backup/middle", "HEAD"]);
    let original = backup_refs(path);
    assert_eq!(original.len(), 1);
    for name in ["refs/gitx/backup/first", "refs/gitx/backup/z-last"] {
        git(path, &["update-ref", name, "HEAD"]);
        assert!(backup_refs(path).contains(&original[0]));
    }
}

#[test]
fn backup_snapshot_distinguishes_changed_objects_and_symbolic_targets() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let name = "refs/gitx/backup/topic";
    git(path, &["update-ref", name, "HEAD"]);
    let original = backup_refs(path);
    git(path, &["update-ref", name, "HEAD~1"]);
    assert_ne!(backup_refs(path), original);
    git(path, &["update-ref", name, "HEAD"]);
    assert_eq!(backup_refs(path), original);
    git(path, &["symbolic-ref", name, "refs/heads/main"]);
    let symbolic = backup_refs(path);
    assert_ne!(symbolic, original);
    git(path, &["branch", "same-target"]);
    git(path, &["symbolic-ref", name, "refs/heads/same-target"]);
    assert_ne!(backup_refs(path), symbolic);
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

async fn concurrent_source_move_is_not_lost(kind: &str) {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let original = git(path, &["rev-parse", "HEAD~1"]);
    let moved = git(path, &["rev-parse", "HEAD"]);
    git(path, &[kind, "topic", &original]);
    let source = format!("refs/{}/topic", namespace(kind));
    // A separate real Git process moves the source after a backup is published.
    // Only react to backup creation, so the nested source update cannot recurse.
    write_hook(path, &format!(
        "#!/bin/sh\n[ \"$1\" = committed ] || exit 0\nwhile read old new ref; do\n case \"$ref\" in refs/gitx/backup/*)\n  git update-ref {source} {moved} && printf moved > .git/qa187-moved\n ;; esac\ndone\nexit 0\n"
    ));
    let result = remove(&GitRunner::new("git"), path, kind, "topic").await;
    assert_eq!(fs::read(path.join(".git/qa187-moved")).unwrap(), b"moved");
    let current = Command::new("git")
        .current_dir(path)
        .args(["rev-parse", "--verify", &source])
        .output()
        .unwrap();
    let backups = git(
        path,
        &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"],
    );
    assert!(
        (current.status.success() && String::from_utf8_lossy(&current.stdout).trim() == moved)
            || (result.as_ref().is_ok_and(|sha| sha == &moved)
                && backups.lines().any(|sha| sha == moved)),
        "external update lost: kind={kind}, original={original}, moved={moved}, result={result:?}, current={current:?}, backups={backups}"
    );
    assert_eq!(git(path, &["rev-parse", "HEAD"]), moved);
    assert!(git(path, &["status", "--porcelain"]).is_empty());
}

#[tokio::test]
async fn concurrent_branch_move_after_backup_is_preserved() {
    concurrent_source_move_is_not_lost("branch").await;
}

#[tokio::test]
async fn concurrent_tag_move_after_backup_is_preserved() {
    concurrent_source_move_is_not_lost("tag").await;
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
async fn tag_backup_and_delete_share_one_transaction() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["tag", "topic"]);
    let sha = git(path, &["rev-parse", "refs/tags/topic"]);
    write_hook(path, "#!/bin/sh\ncat > .git/qa187-transaction-\"$1\"\n");
    assert_eq!(
        remove(&GitRunner::new("git"), path, "tag", "topic")
            .await
            .unwrap(),
        sha
    );
    let prepared = fs::read_to_string(path.join(".git/qa187-transaction-prepared")).unwrap();
    let committed = fs::read_to_string(path.join(".git/qa187-transaction-committed")).unwrap();
    assert_eq!(prepared, committed);
    let zero = "0".repeat(sha.len());
    assert_eq!(prepared.lines().count(), 2);
    assert!(prepared
        .lines()
        .any(|line| line.starts_with(&format!("{zero} {sha} refs/gitx/backup/tag-"))));
    assert!(prepared
        .lines()
        .any(|line| line == format!("{sha} {zero} refs/tags/topic")));
    assert!(!Command::new("git")
        .current_dir(path)
        .args(["show-ref", "--verify", "--quiet", "refs/tags/topic"])
        .status()
        .unwrap()
        .success());
}

#[tokio::test]
async fn tag_delete_hook_veto_preserves_source_and_creates_no_backup() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["tag", "topic"]);
    let refs = git(path, &["show-ref"]);
    write_hook(path, "#!/bin/sh\n[ \"$1\" != prepared ] || exit 1\n");
    assert!(remove(&GitRunner::new("git"), path, "tag", "topic")
        .await
        .is_err());
    assert_eq!(git(path, &["show-ref"]), refs);
    assert!(git(path, &["for-each-ref", "refs/gitx/backup"]).is_empty());
}

#[tokio::test]
async fn locked_tag_aborts_backup_and_deletion() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["tag", "topic"]);
    let refs = git(path, &["show-ref"]);
    fs::write(path.join(".git/refs/tags/topic.lock"), b"external lock").unwrap();
    assert!(remove(&GitRunner::new("git"), path, "tag", "topic")
        .await
        .is_err());
    assert_eq!(git(path, &["show-ref"]), refs);
    assert_eq!(
        fs::read(path.join(".git/refs/tags/topic.lock")).unwrap(),
        b"external lock"
    );
    assert!(git(path, &["for-each-ref", "refs/gitx/backup"]).is_empty());
}

#[tokio::test]
async fn deleting_symbolic_tag_preserves_its_target() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(
        path,
        &["symbolic-ref", "refs/tags/topic", "refs/heads/main"],
    );
    let sha = git(path, &["rev-parse", "refs/heads/main"]);
    assert_eq!(
        remove(&GitRunner::new("git"), path, "tag", "topic")
            .await
            .unwrap(),
        sha
    );
    assert_eq!(git(path, &["rev-parse", "refs/heads/main"]), sha);
    assert_eq!(
        git(
            path,
            &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"]
        ),
        sha
    );
    assert!(!path.join(".git/refs/tags/topic").exists());
}

#[tokio::test]
async fn packed_tag_deletion_preserves_annotated_object_and_other_refs() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    git(
        path,
        &["tag", "-a", "topic", "HEAD~1", "-m", "keep annotation"],
    );
    git(path, &["tag", "unrelated", "HEAD"]);
    git(path, &["pack-refs", "--all", "--prune"]);
    let tag = git(path, &["rev-parse", "refs/tags/topic"]);
    let head = git(path, &["rev-parse", "HEAD"]);
    assert_eq!(
        remove(&GitRunner::new("git"), path, "tag", "topic")
            .await
            .unwrap(),
        tag
    );
    assert_eq!(git(path, &["rev-parse", "refs/tags/unrelated"]), head);
    assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
    assert_eq!(
        git(
            path,
            &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"]
        ),
        tag
    );
    assert_eq!(git(path, &["cat-file", "-t", &tag]), "tag");
    assert!(git(path, &["cat-file", "-p", &tag]).ends_with("keep annotation"));
}

#[tokio::test]
async fn tag_name_with_quotes_uses_literal_transaction_fields() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    let name = "release/中文'v1";
    git(path, &["tag", name]);
    let sha = git(path, &["rev-parse", "HEAD"]);
    assert_eq!(
        remove(&GitRunner::new("git"), path, "tag", name)
            .await
            .unwrap(),
        sha
    );
    assert!(git(path, &["for-each-ref", "refs/tags"]).is_empty());
    assert_eq!(
        git(
            path,
            &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"]
        ),
        sha
    );
}

#[tokio::test]
async fn tag_is_locked_against_external_updates_during_delete_transaction() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    git(path, &["tag", "topic"]);
    let sha = git(path, &["rev-parse", "refs/tags/topic"]);
    write_hook(path, "#!/bin/sh\n[ \"$1\" = prepared ] || exit 0\nif git update-ref refs/tags/topic HEAD~1 2> .git/qa187-lock-error; then\n printf moved > .git/qa187-lock-result\n exit 1\nelse\n printf blocked > .git/qa187-lock-result\nfi\n");
    assert_eq!(
        remove(&GitRunner::new("git"), path, "tag", "topic")
            .await
            .unwrap(),
        sha
    );
    assert_eq!(
        fs::read(path.join(".git/qa187-lock-result")).unwrap(),
        b"blocked"
    );
    assert!(fs::read_to_string(path.join(".git/qa187-lock-error"))
        .unwrap()
        .contains("cannot lock ref"));
    assert_eq!(
        git(
            path,
            &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"]
        ),
        sha
    );
    assert!(git(path, &["for-each-ref", "refs/tags"]).is_empty());
}

#[tokio::test]
async fn branch_removed_after_backup_aborts_deletion() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    let head = git(path, &["rev-parse", "HEAD"]);
    write_hook(path, "#!/bin/sh\n[ \"$1\" = committed ] || exit 0\nwhile read old new ref; do\n case \"$ref\" in refs/gitx/backup/*)\n  git update-ref -d refs/heads/topic && printf removed > .git/qa187-removed\n ;; esac\ndone\nexit 0\n");
    assert!(remove(&GitRunner::new("git"), path, "branch", "topic")
        .await
        .is_err());
    assert_eq!(
        fs::read(path.join(".git/qa187-removed")).unwrap(),
        b"removed"
    );
    assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
    assert_eq!(
        git(
            path,
            &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"]
        ),
        head
    );
    assert!(git(path, &["for-each-ref", "refs/heads/topic"]).is_empty());
}

#[tokio::test]
async fn branch_delete_keeps_upstream_merge_rules_and_config_cleanup() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic", "HEAD"]);
    git(path, &["branch", "upstream", "HEAD"]);
    git(path, &["branch", "--set-upstream-to=upstream", "topic"]);
    git(
        path,
        &["config", "branch.topic.description", "topic description"],
    );
    git(path, &["checkout", "--detach", "HEAD~1"]);
    let head = git(path, &["rev-parse", "HEAD"]);
    let source = git(path, &["rev-parse", "refs/heads/topic"]);
    // Merged into its configured upstream is sufficient, even if not in HEAD.
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(path, "topic", false, &CancellationToken::new())
            .await
            .unwrap(),
        source
    );
    assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
    let config = Command::new("git")
        .current_dir(path)
        .args(["config", "--get-regexp", "^branch\\.topic\\."])
        .output()
        .unwrap();
    assert_eq!(config.status.code(), Some(1));
    assert!(config.stdout.is_empty());
    assert_eq!(git(path, &["rev-parse", "refs/heads/upstream"]), source);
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
