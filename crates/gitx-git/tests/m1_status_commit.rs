//! M1 vertical-slice integration: status → stage → commit → log.

use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use tokio_util::sync::CancellationToken;

#[tokio::test]
async fn dirty_stage_commit_appears_in_log() {
    let repo = FixtureBuilder::new().build("dirty").expect("fixture");
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let cwd = repo.path();

    let status = runner
        .status_get(cwd, &cwd.display().to_string(), 1, &cancel)
        .await
        .expect("status");
    assert!(
        status
            .files
            .iter()
            .any(|f| f.path == "README.md" && f.worktree_status == "M"),
        "expected modified README.md, got {:?}",
        status.files
    );

    runner
        .stage_paths(cwd, &["README.md".into()], &cancel)
        .await
        .expect("stage");

    let status2 = runner
        .status_get(cwd, &cwd.display().to_string(), 2, &cancel)
        .await
        .expect("status after stage");
    assert!(
        status2
            .files
            .iter()
            .any(|f| f.path == "README.md" && f.index_status == "M"),
        "expected staged README.md"
    );

    let result = runner
        .commit_create(cwd, "update readme", false, false, &cancel)
        .await
        .expect("commit");
    assert_eq!(result.subject, "update readme");
    assert!(!result.sha.is_empty());

    let (commits, _) = runner
        .log_page(cwd, 0, 10, &gitx_core::LogFilters::default(), &cancel)
        .await
        .expect("log");
    assert!(commits.iter().any(|c| c.subject == "update readme"));
}

#[tokio::test]
async fn stage_and_add_only_the_named_paths() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();

    for path in ["file[1].txt", "file1.txt"] {
        std::fs::write(cwd.join(path), "base").unwrap();
    }
    runner
        .stage_paths(cwd, &[".".into()], &cancel)
        .await
        .unwrap();
    runner
        .commit_create(cwd, "Fixture", false, false, &cancel)
        .await
        .unwrap();

    for path in ["file[1].txt", "file1.txt", "new[1].txt", "new1.txt"] {
        std::fs::write(cwd.join(path), "modified").unwrap();
    }
    runner
        .stage_paths(cwd, &["file[1].txt".into()], &cancel)
        .await
        .unwrap();
    runner
        .add_paths(cwd, &["new[1].txt".into()], false, &cancel)
        .await
        .unwrap();

    let status = runner.status_get(cwd, "fixture", 1, &cancel).await.unwrap();
    for (name, index, worktree) in [
        ("file[1].txt", "M", "."),
        ("file1.txt", ".", "M"),
        ("new[1].txt", "A", "."),
        ("new1.txt", "?", "?"),
    ] {
        let file = status.files.iter().find(|f| f.path == name).unwrap();
        assert_eq!(
            (file.index_status.as_str(), file.worktree_status.as_str()),
            (index, worktree),
            "{name}"
        );
    }
}
