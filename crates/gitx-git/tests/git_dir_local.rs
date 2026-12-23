use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use tokio_util::sync::CancellationToken;

#[tokio::test]
async fn native_git_dir_does_not_need_to_spawn_git() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let runner = GitRunner::new("gitx-missing-git-bin");
    let dir = runner
        .git_dir(repo.path(), &CancellationToken::new())
        .await
        .expect("filesystem git dir");
    assert_eq!(dir, repo.path().join(".git"));
}
