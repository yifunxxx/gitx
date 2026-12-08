use gitx_git::GitRunner;
use std::{path::Path, process::Command};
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

fn repo(head: bool) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    git(dir.path(), &["init"]);
    git(dir.path(), &["config", "user.name", "QA"]);
    git(dir.path(), &["config", "user.email", "qa@example.invalid"]);
    git(dir.path(), &["config", "core.autocrlf", "false"]);
    if head {
        std::fs::write(dir.path().join("keep.txt"), "committed\n").unwrap();
        git(dir.path(), &["add", "."]);
        git(dir.path(), &["commit", "-m", "base"]);
    }
    dir
}

#[tokio::test]
async fn old_checkout_reproduces_new_file_pathspec_error_without_deleting_it() {
    let dir = repo(true);
    let cwd = dir.path();
    std::fs::write(cwd.join("new.sql"), "select 1;\n").unwrap();
    git(cwd, &["add", "new.sql"]);
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    runner
        .unstage_paths(cwd, &["new.sql".into()], &cancel)
        .await
        .unwrap();
    let error = runner
        .checkout_path_from_rev(cwd, "HEAD", "new.sql", &cancel)
        .await
        .unwrap_err();
    assert!(error.message.contains("pathspec"), "{error:?}");
    assert_eq!(
        std::fs::read_to_string(cwd.join("new.sql")).unwrap(),
        "select 1;\n"
    );
}

#[tokio::test]
async fn deletes_only_selected_new_files_in_all_index_states_with_or_without_head() {
    for head in [true, false] {
        for state in ["untracked", "added", "modified", "deleted", "intent"] {
            let dir = repo(head);
            let cwd = dir.path();
            std::fs::create_dir(cwd.join("demo")).unwrap();
            let path = "demo/测试 [1].sql";
            let neighbor = "demo/测试 1.sql";
            std::fs::write(cwd.join(path), "select 1;\n").unwrap();
            std::fs::write(cwd.join(neighbor), "keep staged\n").unwrap();
            git(cwd, &["add", "--", neighbor]);
            if state != "untracked" {
                git(
                    cwd,
                    &[
                        "--literal-pathspecs",
                        "add",
                        if state == "intent" { "-N" } else { "-A" },
                        "--",
                        path,
                    ],
                );
            }
            if state == "modified" {
                std::fs::write(cwd.join(path), "select 2;\n").unwrap();
            }
            if state == "deleted" {
                std::fs::remove_file(cwd.join(path)).unwrap();
            }
            let before = git(cwd, &["show", &format!(":{neighbor}")]);
            GitRunner::new("git")
                .rollback_new_file(cwd, path, &CancellationToken::new())
                .await
                .unwrap_or_else(|error| panic!("head={head}, state={state}: {error:?}"));
            assert!(!cwd.join(path).exists(), "{state}");
            assert!(git(cwd, &["--literal-pathspecs", "ls-files", "--", path]).is_empty());
            assert_eq!(git(cwd, &["show", &format!(":{neighbor}")]), before);
            assert_eq!(
                std::fs::read_to_string(cwd.join(neighbor)).unwrap(),
                "keep staged\n"
            );
            if head {
                assert_eq!(
                    std::fs::read_to_string(cwd.join("keep.txt")).unwrap(),
                    "committed\n"
                );
            }
        }
    }
}

#[tokio::test]
async fn committed_files_and_staged_deletions_cannot_be_deleted_as_new() {
    for deleted in [false, true] {
        let dir = repo(true);
        let cwd = dir.path();
        if deleted {
            git(cwd, &["rm", "--cached", "keep.txt"]);
        }
        std::fs::write(cwd.join("keep.txt"), "precious edits\n").unwrap();
        let index = std::fs::read(cwd.join(".git/index")).unwrap();
        assert!(GitRunner::new("git")
            .rollback_new_file(cwd, "keep.txt", &CancellationToken::new())
            .await
            .is_err());
        assert_eq!(
            std::fs::read_to_string(cwd.join("keep.txt")).unwrap(),
            "precious edits\n"
        );
        assert_eq!(std::fs::read(cwd.join(".git/index")).unwrap(), index);
    }
}

#[tokio::test]
async fn locked_index_and_cancellation_preserve_new_file_and_index() {
    for cancelled in [false, true] {
        let dir = repo(true);
        let cwd = dir.path();
        std::fs::write(cwd.join("new.sql"), "keep\n").unwrap();
        git(cwd, &["add", "new.sql"]);
        let index = std::fs::read(cwd.join(".git/index")).unwrap();
        let cancel = CancellationToken::new();
        if cancelled {
            cancel.cancel();
        } else {
            std::fs::write(cwd.join(".git/index.lock"), "lock").unwrap();
        }
        assert!(GitRunner::new("git")
            .rollback_new_file(cwd, "new.sql", &cancel)
            .await
            .is_err());
        assert_eq!(
            std::fs::read_to_string(cwd.join("new.sql")).unwrap(),
            "keep\n"
        );
        assert_eq!(std::fs::read(cwd.join(".git/index")).unwrap(), index);
    }
}

#[tokio::test]
async fn directories_metadata_ignored_paths_and_renames_are_rejected() {
    let dir = repo(true);
    let cwd = dir.path();
    std::fs::create_dir(cwd.join("folder")).unwrap();
    std::fs::write(cwd.join("folder/keep.sql"), "keep\n").unwrap();
    std::fs::write(cwd.join(".gitignore"), "ignored.sql\n").unwrap();
    std::fs::write(cwd.join("ignored.sql"), "keep ignored\n").unwrap();
    git(cwd, &["mv", "keep.txt", "renamed.txt"]);
    let index = std::fs::read(cwd.join(".git/index")).unwrap();
    let runner = GitRunner::new("git");
    for path in [
        "folder",
        "folder/",
        ".git/index",
        "../outside",
        "ignored.sql",
        "renamed.txt",
        "missing.sql",
    ] {
        assert!(
            runner
                .rollback_new_file(cwd, path, &CancellationToken::new())
                .await
                .is_err(),
            "{path}"
        );
    }
    assert_eq!(std::fs::read(cwd.join(".git/index")).unwrap(), index);
    assert_eq!(
        std::fs::read_to_string(cwd.join("folder/keep.sql")).unwrap(),
        "keep\n"
    );
    assert_eq!(
        std::fs::read_to_string(cwd.join("ignored.sql")).unwrap(),
        "keep ignored\n"
    );
    assert_eq!(
        std::fs::read_to_string(cwd.join("renamed.txt")).unwrap(),
        "committed\n"
    );
}

#[tokio::test]
async fn broken_head_is_an_error_not_permission_to_delete() {
    let dir = repo(true);
    let cwd = dir.path();
    std::fs::write(cwd.join("new.sql"), "keep\n").unwrap();
    git(cwd, &["add", "new.sql"]);
    std::fs::write(
        cwd.join(".git/HEAD"),
        "1234567890123456789012345678901234567890ab\n",
    )
    .unwrap();
    let index = std::fs::read(cwd.join(".git/index")).unwrap();
    assert!(GitRunner::new("git")
        .rollback_new_file(cwd, "new.sql", &CancellationToken::new())
        .await
        .is_err());
    assert_eq!(std::fs::read(cwd.join(".git/index")).unwrap(), index);
    assert_eq!(
        std::fs::read_to_string(cwd.join("new.sql")).unwrap(),
        "keep\n"
    );
}

#[tokio::test]
async fn unmerged_addition_is_not_a_confirmed_new_file() {
    use std::io::Write;
    use std::process::Stdio;
    let dir = repo(true);
    let cwd = dir.path();
    let blob = git(cwd, &["rev-parse", "HEAD:keep.txt"]);
    std::fs::write(cwd.join("conflict.sql"), "keep resolution\n").unwrap();
    let mut update = Command::new("git")
        .current_dir(cwd)
        .args(["update-index", "--index-info"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(
        update.stdin.take().unwrap(),
        "100644 {blob} 2\tconflict.sql"
    )
    .unwrap();
    assert!(update.wait().unwrap().success());
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let status = runner.status_get(cwd, "test", 0, &cancel).await.unwrap();
    let file = status
        .files
        .iter()
        .find(|file| file.path == "conflict.sql")
        .unwrap();
    assert!(matches!(file.kind, gitx_core::FileChangeKind::Unmerged));
    assert!(file.index_status == "A" || file.worktree_status == "A");
    let index = std::fs::read(cwd.join(".git/index")).unwrap();
    assert!(runner
        .rollback_new_file(cwd, "conflict.sql", &cancel)
        .await
        .is_err());
    assert_eq!(std::fs::read(cwd.join(".git/index")).unwrap(), index);
    assert_eq!(
        std::fs::read_to_string(cwd.join("conflict.sql")).unwrap(),
        "keep resolution\n"
    );
}
