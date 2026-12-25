use gitx_git::{GitRunner, LfsAction::*};
use gitx_testkit::FixtureBuilder;
use std::{fs, path::Path, process::Command};
use tokio_util::sync::CancellationToken;

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?} {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[tokio::test]
async fn rejects_options_and_non_remote_destinations() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let runner = GitRunner::new("git");
    for action in [
        Track("--help"),
        Track("../out"),
        Untrack("*.a\n*.b"),
        Fetch("-x"),
        Push("unknown"),
    ] {
        assert!(runner
            .lfs(repo.path(), action, &CancellationToken::new())
            .await
            .is_err());
    }
}

#[tokio::test]
async fn local_roundtrip() {
    if !Command::new("git")
        .args(["lfs", "version"])
        .output()
        .unwrap()
        .status
        .success()
    {
        eprintln!("requires git-lfs");
        return;
    }
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let root = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let run = |action| runner.lfs(root, action, &cancel);
    assert!(run(Version).await.unwrap().contains("git-lfs"));
    run(Install).await.unwrap();
    assert!(git(root, &["config", "--local", "filter.lfs.clean"]).contains("git-lfs"));
    run(Track("*.psd")).await.unwrap();
    assert!(run(Rules).await.unwrap().contains("*.psd"));
    fs::write(root.join("sample.psd"), b"\0large file").unwrap();
    git(root, &["add", ".gitattributes", "sample.psd"]);
    assert!(git(root, &["show", ":sample.psd"]).contains("git-lfs.github.com/spec"));
    git(root, &["commit", "-m", "lfs"]);
    assert!(run(Files).await.unwrap().contains("sample.psd"));
    run(Status).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    git(temp.path(), &["init", "--bare"]);
    git(
        root,
        &["remote", "add", "backup", temp.path().to_str().unwrap()],
    );
    run(Push("backup")).await.unwrap();
    git(root, &["push", "backup", "HEAD:refs/heads/main"]);
    let clone = tempfile::tempdir().unwrap();
    let output = Command::new("git")
        .env("GIT_LFS_SKIP_SMUDGE", "1")
        .args([
            "clone",
            "-b",
            "main",
            temp.path().to_str().unwrap(),
            clone.path().to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(output.status.success());
    let sample = clone.path().join("sample.psd");
    assert!(fs::read_to_string(&sample)
        .unwrap()
        .contains("git-lfs.github.com/spec"));
    runner
        .lfs(clone.path(), Fetch("origin"), &cancel)
        .await
        .unwrap();
    runner.lfs(clone.path(), Checkout, &cancel).await.unwrap();
    assert_eq!(fs::read(sample).unwrap(), b"\0large file");
    runner
        .lfs(clone.path(), Pull("origin"), &cancel)
        .await
        .unwrap();
    run(Untrack("*.psd")).await.unwrap();
    assert!(!run(Rules).await.unwrap().contains("*.psd"));
}
