use gitx_core::{ErrorCode, StagingBlockAction::*};
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::{fs, path::Path, process::Command};
use tokio_util::sync::CancellationToken;

const FILE: &str = "sample.txt";
const HEAD: &str = "first-head\r\nseparator\nsecond-head\r\ntail";
const INDEX: &str = "first-index\r\nseparator\nsecond-index\r\ntail";
const LOCAL: &str = "first-local\nseparator\nsecond-local\ntail";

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

fn fixture(cwd: &Path) {
    git(cwd, &["config", "core.autocrlf", "false"]);
    fs::write(cwd.join(FILE), HEAD).unwrap();
    git(cwd, &["add", "--", FILE]);
    git(cwd, &["commit", "-m", "three versions"]);
    fs::write(cwd.join(FILE), INDEX).unwrap();
    fs::write(cwd.join("other.txt"), "unrelated staged\n").unwrap();
    git(cwd, &["add", "--", FILE, "other.txt"]);
    fs::write(cwd.join(FILE), LOCAL).unwrap();
}

#[tokio::test]
async fn each_arrow_transfers_only_its_block_inside_the_same_context_hunk() {
    for (action, pair, expected_index, expected_local) in [
        (
            Stage,
            (INDEX, LOCAL),
            "first-index\r\nseparator\nsecond-local\ntail",
            LOCAL,
        ),
        (
            Unstage,
            (HEAD, INDEX),
            "first-index\r\nseparator\nsecond-head\r\ntail",
            LOCAL,
        ),
        (
            Revert,
            (INDEX, LOCAL),
            INDEX,
            "first-local\nseparator\nsecond-index\r\ntail",
        ),
    ] {
        let repo = FixtureBuilder::new().build("clean").unwrap();
        let cwd = repo.path();
        fixture(cwd);
        let head = git(cwd, &["rev-parse", "HEAD"]);
        let other = git(cwd, &["ls-files", "--stage", "--", "other.txt"]);
        let original_index = fs::read(cwd.join(".git/index")).unwrap();
        GitRunner::new("git")
            .apply_staging_block(cwd, FILE, action, 1, pair, &CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(
            git(cwd, &["show", ":sample.txt"]),
            expected_index.as_bytes()
        );
        assert_eq!(fs::read(cwd.join(FILE)).unwrap(), expected_local.as_bytes());
        assert_eq!(git(cwd, &["ls-files", "--stage", "--", "other.txt"]), other);
        assert_eq!(git(cwd, &["rev-parse", "HEAD"]), head);
        if action == Revert {
            assert_eq!(fs::read(cwd.join(".git/index")).unwrap(), original_index);
        }
        assert!(!cwd.join(".git/index.lock").exists());
    }
}

#[tokio::test]
async fn rejects_stale_snapshots_invalid_blocks_and_an_external_lock_without_writing() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    fixture(cwd);
    let index_path = cwd.join(".git/index");
    let original_index = fs::read(&index_path).unwrap();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    for (action, block, pair) in [
        (Stage, 0, (INDEX, "stale local")),
        (Unstage, 0, ("stale head", INDEX)),
        (Revert, 0, ("stale index", LOCAL)),
        (Stage, 999, (INDEX, LOCAL)),
    ] {
        assert!(runner
            .apply_staging_block(cwd, FILE, action, block, pair, &cancel)
            .await
            .is_err());
        assert_eq!(fs::read(&index_path).unwrap(), original_index);
        assert_eq!(fs::read(cwd.join(FILE)).unwrap(), LOCAL.as_bytes());
    }
    let external = cwd.join(".git/index.lock");
    fs::write(&external, b"external writer").unwrap();
    let error = runner
        .apply_staging_block(cwd, FILE, Revert, 0, (INDEX, LOCAL), &cancel)
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::IndexLocked);
    assert_eq!(fs::read(external).unwrap(), b"external writer");
    assert_eq!(fs::read(index_path).unwrap(), original_index);
    assert_eq!(fs::read(cwd.join(FILE)).unwrap(), LOCAL.as_bytes());
}

#[test]
fn insertion_and_deletion_keep_exact_neighbors() {
    use gitx_diff::transfer_change_block;
    let base = "a\r\nkeep\nold\r\nlast";
    let changed = "a\r\nadded\nkeep\nlast";
    assert_eq!(
        transfer_change_block(base, changed, 0, false).as_deref(),
        Some("a\r\nadded\nkeep\nold\r\nlast")
    );
    assert_eq!(
        transfer_change_block(base, changed, 1, false).as_deref(),
        Some("a\r\nkeep\nlast")
    );
    assert_eq!(
        transfer_change_block(base, changed, 1, true).as_deref(),
        Some("a\r\nadded\nkeep\nold\r\nlast")
    );
}
