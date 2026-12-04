use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::{fs, path::Path, process::Command};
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

#[tokio::test]
async fn stale_target_does_not_undo_a_newer_commit() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let selected = git(path, &["rev-parse", "HEAD"]);
    git(
        path,
        &["commit", "--allow-empty", "-m", "newer external commit"],
    );
    let head = git(path, &["rev-parse", "HEAD"]);
    assert_ne!(head, selected);
    let refs = git(path, &["show-ref"]);
    let index = git(path, &["write-tree"]);
    let result = GitRunner::new("git")
        .uncommit(path, Some(&selected), &CancellationToken::new())
        .await;
    let error = result.expect_err("an old menu must not undo the newer HEAD");
    assert_eq!(error.code, gitx_core::ErrorCode::StaleUncommit);
    assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
    assert_eq!(git(path, &["show-ref"]), refs);
    assert_eq!(git(path, &["write-tree"]), index);
    assert!(!path.join(".git/ORIG_HEAD").exists());
}

#[tokio::test]
async fn selected_and_global_uncommit_preserve_checkout_and_support_undo() {
    for detached in [false, true] {
        for global in [false, true] {
            let repo = FixtureBuilder::new().build("linear-history").unwrap();
            let path = repo.path();
            git(path, &["config", "core.autocrlf", "false"]);
            if detached {
                git(path, &["checkout", "--detach"]);
            }
            let head = git(path, &["rev-parse", "HEAD"]);
            let parent = git(path, &["rev-parse", "HEAD^"]);
            fs::write(path.join("a.txt"), "staged\n").unwrap();
            git(path, &["add", "a.txt"]);
            fs::write(path.join("a.txt"), "unstaged\n").unwrap();
            fs::write(path.join("local.txt"), "untracked\n").unwrap();
            let index = git(path, &["write-tree"]);
            let runner = GitRunner::new("git");
            let cancel = CancellationToken::new();
            let result = runner
                .with_rewrite_undo(
                    path,
                    &cancel,
                    runner.uncommit(path, if global { None } else { Some(&head) }, &cancel),
                )
                .await
                .unwrap();
            assert_eq!(result.old_head, head);
            assert_eq!(result.new_head, parent);
            assert_eq!(git(path, &["rev-parse", "HEAD"]), parent);
            assert_eq!(git(path, &["rev-parse", "ORIG_HEAD"]), head);
            assert_eq!(git(path, &["write-tree"]), index);
            assert_eq!(fs::read(path.join("a.txt")).unwrap(), b"unstaged\n");
            assert_eq!(fs::read(path.join("local.txt")).unwrap(), b"untracked\n");
            assert!(git(path, &["diff", "--cached", "--name-only"]).contains("c.txt"));
            assert!(
                git(path, &["reflog", "-1", "--format=%gs", "HEAD"]).contains("gitx: undo commit")
            );
            runner
                .undo_rewrite(
                    path,
                    result.backup_ref.as_ref().unwrap(),
                    true,
                    result.undo_head.as_ref().unwrap(),
                    &cancel,
                )
                .await
                .unwrap();
            assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
            assert_eq!(git(path, &["write-tree"]), index);
            assert_eq!(fs::read(path.join("a.txt")).unwrap(), b"unstaged\n");
        }
    }
}

#[tokio::test]
async fn root_and_merge_commits_are_rejected_without_new_refs() {
    for merge in [false, true] {
        let repo = FixtureBuilder::new().build("linear-history").unwrap();
        let path = repo.path();
        if merge {
            git(path, &["checkout", "-b", "side", "HEAD~1"]);
            git(path, &["commit", "--allow-empty", "-m", "side"]);
            git(path, &["checkout", "main"]);
            git(path, &["merge", "--no-ff", "-m", "merge", "side"]);
        } else {
            git(path, &["checkout", "--detach", "HEAD~2"]);
        }
        let head = git(path, &["rev-parse", "HEAD"]);
        let refs = git(path, &["show-ref"]);
        let index = git(path, &["write-tree"]);
        GitRunner::new("git")
            .uncommit(path, Some(&head), &CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
        assert_eq!(git(path, &["show-ref"]), refs);
        assert_eq!(git(path, &["write-tree"]), index);
    }
}

#[tokio::test]
async fn a_ref_lock_rejects_both_head_and_orig_head_updates() {
    for locked in ["refs/heads/main.lock", "ORIG_HEAD.lock"] {
        let repo = FixtureBuilder::new().build("linear-history").unwrap();
        let path = repo.path();
        let head = git(path, &["rev-parse", "HEAD"]);
        let original = git(path, &["rev-parse", "HEAD~2"]);
        git(path, &["update-ref", "ORIG_HEAD", &original]);
        fs::write(path.join(".git").join(locked), "held by regression").unwrap();
        let index = git(path, &["write-tree"]);
        GitRunner::new("git")
            .uncommit(path, Some(&head), &CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
        assert_eq!(git(path, &["rev-parse", "ORIG_HEAD"]), original);
        assert_eq!(git(path, &["write-tree"]), index);
    }
}

#[tokio::test]
async fn head_changed_during_backup_is_not_rewound() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let head = git(path, &["rev-parse", "HEAD"]);
    git(path, &["commit", "--allow-empty", "-m", "external future"]);
    let future = git(path, &["rev-parse", "HEAD"]);
    git(path, &["reset", "--soft", &head]);
    let original = git(path, &["rev-parse", "ORIG_HEAD"]);
    let hook = path.join(".git/hooks/reference-transaction");
    fs::write(&hook, format!("#!/bin/sh\n[ \"$1\" = committed ] || exit 0\nwhile read old new ref; do\n case \"$ref\" in refs/gitx/backup/uncommit-*)\n git -c core.hooksPath=/dev/null update-ref HEAD {future} {head} || exit 1\n ;; esac\ndone\n")).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
    git(path, &["config", "core.hooksPath", ".git/hooks"]);
    let index = git(path, &["write-tree"]);
    GitRunner::new("git")
        .uncommit(path, Some(&head), &CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(git(path, &["rev-parse", "HEAD"]), future);
    assert_eq!(git(path, &["rev-parse", "ORIG_HEAD"]), original);
    assert_eq!(git(path, &["write-tree"]), index);
}

#[tokio::test]
async fn unresolved_index_is_not_rebased_by_uncommit() {
    use std::io::Write;
    use std::process::Stdio;
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    let head = git(path, &["rev-parse", "HEAD"]);
    let blob = git(path, &["rev-parse", "HEAD:a.txt"]);
    let mut process = Command::new("git")
        .current_dir(path)
        .args(["update-index", "--index-info"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(
        process.stdin.take().unwrap(),
        "100644 {blob} 1\tconflict.txt\n100644 {blob} 2\tconflict.txt"
    )
    .unwrap();
    assert!(process.wait().unwrap().success());
    let unmerged = git(path, &["ls-files", "--unmerged"]);
    let refs = git(path, &["show-ref"]);
    let error = GitRunner::new("git")
        .uncommit(path, Some(&head), &CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(error.code, gitx_core::ErrorCode::MergeConflict);
    assert_eq!(git(path, &["rev-parse", "HEAD"]), head);
    assert_eq!(git(path, &["show-ref"]), refs);
    assert_eq!(git(path, &["ls-files", "--unmerged"]), unmerged);
    assert!(!path.join(".git/ORIG_HEAD").exists());
}
