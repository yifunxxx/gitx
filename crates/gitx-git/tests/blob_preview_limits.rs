use gitx_core::ErrorCode;
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::path::Path;
use std::process::Command;
use tokio_util::sync::CancellationToken;

const LIMIT: usize = 5 * 1024 * 1024;
const REVISIONS: [&str; 6] = ["HEAD", "INDEX", ":0", "WORKTREE", "", "worktree"];

fn git(cwd: &Path, args: &[&str]) {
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
}

fn commit(cwd: &Path, files: &[(&str, Vec<u8>)]) {
    git(cwd, &["config", "core.autocrlf", "false"]);
    for (path, bytes) in files {
        std::fs::write(cwd.join(path), bytes).unwrap();
    }
    git(cwd, &["add", "--all"]);
    git(cwd, &["commit", "-m", "preview boundaries"]);
}

#[tokio::test]
async fn exact_limit_is_complete_and_oversized_preview_never_returns_truncated_text() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let files = [
        ("empty.txt", vec![]),
        ("[limit] 中文.txt", vec![b'x'; LIMIT]),
        ("--over.txt", vec![b'y'; LIMIT + 1]),
    ];
    commit(repo.path(), &files);
    let runner = GitRunner::default();
    for rev in REVISIONS {
        for (path, bytes) in &files {
            let out = runner
                .blob_read(repo.path(), rev, path, &CancellationToken::new())
                .await
                .unwrap();
            assert_eq!(out.path, *path);
            assert_eq!(out.rev, rev);
            assert_eq!(out.size, bytes.len() as u64);
            assert!(!out.binary);
            assert_eq!(out.too_large, bytes.len() > LIMIT);
            assert_eq!(
                out.text.as_deref(),
                (bytes.len() <= LIMIT).then(|| std::str::from_utf8(bytes).unwrap())
            );
        }
    }
}

#[tokio::test]
async fn binary_probe_and_lossy_utf8_keep_their_existing_boundaries() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let mut inside = vec![b'a'; 8001];
    inside[7999] = 0;
    let mut outside = vec![b'a'; 8001];
    outside[8000] = 0;
    let mut large = vec![b'a'; LIMIT + 1];
    large[0] = 0;
    let files = [
        ("inside.bin", inside),
        ("outside.txt", outside),
        ("large.bin", large),
        ("invalid.txt", vec![0xff, b'a']),
    ];
    commit(repo.path(), &files);
    for rev in REVISIONS {
        for (index, (path, bytes)) in files.iter().enumerate() {
            let out = GitRunner::default()
                .blob_read(repo.path(), rev, path, &CancellationToken::new())
                .await
                .unwrap();
            assert_eq!(out.binary, index == 0 || index == 2, "{rev} {path}");
            assert_eq!(out.too_large, index == 2);
            assert_eq!(out.size, bytes.len() as u64);
            assert_eq!(
                out.text,
                (!out.binary && !out.too_large)
                    .then(|| String::from_utf8_lossy(bytes).into_owned())
            );
        }
    }
}

#[tokio::test]
async fn full_content_readers_still_return_bytes_beyond_the_preview_limit() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let mut bytes = vec![b'x'; LIMIT + 17];
    bytes[LIMIT..].copy_from_slice(b"full-content-tail");
    commit(repo.path(), &[("large.txt", bytes.clone())]);
    let runner = GitRunner::default();
    for rev in REVISIONS {
        assert_eq!(
            runner
                .read_blob_at(repo.path(), rev, "large.txt", &CancellationToken::new())
                .await
                .unwrap()
                .unwrap(),
            bytes
        );
        assert_eq!(
            runner
                .read_diff_blob_at(repo.path(), rev, "large.txt", &CancellationToken::new())
                .await
                .unwrap()
                .unwrap(),
            bytes
        );
    }
}

#[tokio::test]
async fn special_revisions_missing_paths_directories_and_cancellation_remain_explicit() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let runner = GitRunner::default();
    let cancel = CancellationToken::new();
    std::fs::create_dir(repo.path().join("folder")).unwrap();
    for rev in REVISIONS {
        assert_eq!(
            runner
                .blob_read(repo.path(), rev, "missing.txt", &cancel)
                .await
                .unwrap_err()
                .code,
            ErrorCode::NotFound
        );
    }
    assert_eq!(
        runner
            .blob_read(repo.path(), "EMPTY", "README.md", &cancel)
            .await
            .unwrap_err()
            .code,
        ErrorCode::NotFound
    );
    assert_eq!(
        runner
            .blob_read(repo.path(), "WORKTREE", "folder", &cancel)
            .await
            .unwrap_err()
            .code,
        ErrorCode::FsError
    );
    cancel.cancel();
    for rev in REVISIONS {
        assert_eq!(
            runner
                .blob_read(repo.path(), rev, "README.md", &cancel)
                .await
                .unwrap_err()
                .code,
            ErrorCode::Cancelled
        );
    }
}
