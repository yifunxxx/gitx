use gitx_core::ErrorCode;
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::{fs, path::Path, process::Command};
use tokio_util::sync::CancellationToken;

fn git(cwd: &Path, args: &[&str]) -> Vec<u8> {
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
    out.stdout
}

#[tokio::test]
async fn saving_staged_text_preserves_mode_worktree_other_entries_and_existing_filters() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    fs::write(cwd.join("a file, with space.txt"), b"index\r\ntext\n").unwrap();
    fs::write(cwd.join("other.txt"), "keep staged\n").unwrap();
    // Keep the unrelated entry out of Git's same-second racy-stat validation.
    // This test checks filters on the saved blob, not Git's index maintenance.
    fs::OpenOptions::new()
        .write(true)
        .open(cwd.join("other.txt"))
        .unwrap()
        .set_times(
            fs::FileTimes::new().set_modified(
                std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000),
            ),
        )
        .unwrap();
    let path = "a file, with space.txt";
    git(cwd, &["add", "--", path, "other.txt"]);
    git(cwd, &["update-index", "--chmod=+x", "--", path]);
    git(cwd, &["update-index", "--split-index"]);
    fs::write(cwd.join(path), b"different disk text\n").unwrap();
    git(
        cwd,
        &["config", "filter.neverrun.clean", "does-not-exist-qa461"],
    );
    git(cwd, &["config", "filter.neverrun.required", "true"]);
    fs::write(cwd.join(".gitattributes"), "*.txt filter=neverrun\n").unwrap();
    let original_head = git(cwd, &["rev-parse", "HEAD"]);
    let unrelated = git(cwd, &["ls-files", "--stage", "--", "other.txt"]);
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let (text, version) = runner.staged_text(cwd, path, &cancel).await.unwrap();
    assert_eq!(text, "index\r\ntext\n");
    let next = runner
        .save_staged_text(cwd, path, &version, "index edited\r\ntext\n", &cancel)
        .await
        .unwrap();
    assert!(next.starts_with("100755:"));
    assert_ne!(next, version);
    assert_eq!(
        git(cwd, &["show", &format!(":{path}")]),
        b"index edited\r\ntext\n"
    );
    assert_eq!(fs::read(cwd.join(path)).unwrap(), b"different disk text\n");
    assert_eq!(
        git(cwd, &["ls-files", "--stage", "--", "other.txt"]),
        unrelated
    );
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]), original_head);
    assert!(!cwd.join(".git/index.lock").exists());
}

#[tokio::test]
async fn refuses_stale_binary_missing_directory_or_locked_index_without_touching_index() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"]);
    fs::create_dir_all(cwd.join("folder")).unwrap();
    fs::write(cwd.join("folder/file.txt"), "one\n").unwrap();
    fs::write(cwd.join("binary.bin"), b"one\0two").unwrap();
    git(cwd, &["add", "--", "folder", "binary.bin"]);
    let path = "folder/file.txt";
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let (_, version) = runner.staged_text(cwd, path, &cancel).await.unwrap();
    fs::write(cwd.join(path), "two\n").unwrap();
    git(cwd, &["add", "--", path]);
    let (_, latest) = runner.staged_text(cwd, path, &cancel).await.unwrap();
    let index = cwd.join(".git/index");
    let before = fs::read(&index).unwrap();
    assert!(runner
        .save_staged_text(cwd, path, &version, "stale\n", &cancel)
        .await
        .is_err());
    for path in ["folder", "missing.txt", "binary.bin", "../outside"] {
        assert!(
            runner.staged_text(cwd, path, &cancel).await.is_err(),
            "{path}"
        );
    }
    let lock_path = cwd.join(".git/index.lock");
    fs::write(&lock_path, "other writer").unwrap();
    let failure = runner
        .save_staged_text(cwd, path, &latest, "blocked\n", &cancel)
        .await
        .unwrap_err();
    assert!(matches!(failure.code, ErrorCode::IndexLocked));
    assert_eq!(fs::read(&lock_path).unwrap(), b"other writer");
    assert_eq!(fs::read(index).unwrap(), before);
}
