use gitx_core::{ChangelistCommitFile, CommitOptions, PartialFileSelection};
use gitx_git::{GitInvocation, GitRunner};
use gitx_testkit::FixtureBuilder;
use std::{fs, path::Path};
use tokio_util::sync::CancellationToken;

async fn git(cwd: &Path, args: &[&str]) -> String {
    let out = GitRunner::new("git")
        .run(
            GitInvocation::new(cwd, args.iter().copied()),
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    String::from_utf8(out.stdout).unwrap().replace("\r\n", "\n")
}

fn identity() -> CommitOptions {
    CommitOptions {
        author: Some("Gitx Example <author@example.invalid>".into()),
        author_date: Some("2005-04-03T02:01:00+00:00".into()),
        sign_off: true,
        ..Default::default()
    }
}

async fn assert_metadata(cwd: &Path) {
    let record = git(cwd, &["show", "-s", "--format=%an <%ae>%n%aI%n%B", "HEAD"]).await;
    // Git 2.56 formats `%aI` UTC as `Z`; older Git used `+00:00`.
    assert!(
        record.starts_with("Gitx Example <author@example.invalid>\n2005-04-03T02:01:00Z\n")
            || record
                .starts_with("Gitx Example <author@example.invalid>\n2005-04-03T02:01:00+00:00\n"),
        "{record}"
    );
    assert!(record.contains("\nSigned-off-by: "), "{record}");
}

#[tokio::test]
async fn staged_and_amend_pass_identity_and_signoff_to_git() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    fs::write(cwd.join("README.md"), "included\n").unwrap();
    git(cwd, &["add", "README.md"]).await;
    runner
        .commit_create_with_options(
            cwd,
            "staged",
            false,
            false,
            None,
            None,
            &identity(),
            &cancel,
        )
        .await
        .unwrap();
    assert_metadata(cwd).await;
    runner
        .commit_create_with_options(
            cwd,
            "amended",
            true,
            false,
            None,
            None,
            &CommitOptions::default(),
            &cancel,
        )
        .await
        .unwrap();
    let author = git(cwd, &["show", "-s", "--format=%an <%ae>%n%aI", "HEAD"]).await;
    assert!(
        author.trim() == "Gitx Example <author@example.invalid>\n2005-04-03T02:01:00Z"
            || author.trim() == "Gitx Example <author@example.invalid>\n2005-04-03T02:01:00+00:00",
        "{author}"
    );
}

#[tokio::test]
async fn changelist_and_partial_commit_use_the_same_metadata() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    fs::write(cwd.join("README.md"), "# clean\nselected\n").unwrap();
    runner
        .commit_create_with_options(
            cwd,
            "partial",
            false,
            false,
            None,
            Some(&[PartialFileSelection {
                path: "README.md".into(),
                selected_lines: vec![2],
            }]),
            &identity(),
            &cancel,
        )
        .await
        .unwrap();
    assert_metadata(cwd).await;
    fs::write(cwd.join("other.txt"), "in list\n").unwrap();
    fs::write(cwd.join("do-not-commit.txt"), "keep staged\n").unwrap();
    git(cwd, &["add", "do-not-commit.txt"]).await;
    runner
        .commit_changelist_with_options(
            cwd,
            "from list",
            false,
            false,
            &[ChangelistCommitFile {
                path: "other.txt".into(),
                list_ids: vec![],
                expected_token: None,
            }],
            &identity(),
            &cancel,
        )
        .await
        .unwrap();
    assert_metadata(cwd).await;
    assert_eq!(
        git(cwd, &["diff", "--cached", "--name-only"]).await.trim(),
        "do-not-commit.txt"
    );
}

#[tokio::test]
async fn checks_read_only_candidate_and_return_actionable_file_diagnostics() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let head = git(cwd, &["rev-parse", "HEAD"]).await;
    fs::write(cwd.join("README.md"), "has trailing space \n").unwrap();
    git(cwd, &["add", "README.md"]).await;
    let index = fs::read(cwd.join(".git/index")).unwrap();
    let error = runner
        .commit_create_with_options(
            cwd,
            "",
            false,
            false,
            None,
            None,
            &CommitOptions {
                checks_only: true,
                ..Default::default()
            },
            &cancel,
        )
        .await
        .unwrap_err();
    assert!(
        error.message.contains("README.md:1: trailing whitespace"),
        "{}",
        error.message
    );
    let error = runner
        .commit_create_with_options(
            cwd,
            "blocked",
            false,
            false,
            None,
            None,
            &CommitOptions {
                check_whitespace: true,
                ..Default::default()
            },
            &cancel,
        )
        .await
        .unwrap_err();
    assert!(
        error.message.contains("README.md:1: trailing whitespace"),
        "{}",
        error.message
    );
    assert_eq!(
        error.args.as_ref().and_then(|args| args.get("commitCheck")),
        Some(&serde_json::json!("whitespace"))
    );
    fs::write(cwd.join("selected.txt"), "clean\n").unwrap();
    let result = runner
        .commit_create_with_options(
            cwd,
            "",
            false,
            false,
            Some(&["selected.txt".into()]),
            None,
            &CommitOptions {
                checks_only: true,
                ..Default::default()
            },
            &cancel,
        )
        .await
        .unwrap();
    assert!(result.sha.is_empty());
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]).await, head);
    assert_eq!(fs::read(cwd.join(".git/index")).unwrap(), index);
    assert_eq!(
        fs::read_to_string(cwd.join("selected.txt")).unwrap(),
        "clean\n"
    );
}

#[tokio::test]
async fn commit_all_excludes_untracked_files_and_defers_to_nonempty_index() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let opts = CommitOptions {
        commit_all_when_nothing_staged: true,
        ..Default::default()
    };
    fs::write(cwd.join("README.md"), "modified\n").unwrap();
    fs::write(cwd.join("draft.txt"), "untracked\n").unwrap();
    runner
        .commit_create_with_options(
            cwd,
            "tracked only",
            false,
            false,
            None,
            None,
            &opts,
            &cancel,
        )
        .await
        .unwrap();
    assert_eq!(
        git(cwd, &["show", "--format=", "--name-only", "HEAD"])
            .await
            .trim(),
        "README.md"
    );
    fs::write(cwd.join("README.md"), "not staged\n").unwrap();
    git(cwd, &["add", "draft.txt"]).await;
    runner
        .commit_create_with_options(cwd, "staged only", false, false, None, None, &opts, &cancel)
        .await
        .unwrap();
    assert_eq!(
        git(cwd, &["show", "--format=", "--name-only", "HEAD"])
            .await
            .trim(),
        "draft.txt"
    );
    assert_eq!(
        git(cwd, &["status", "--porcelain"]).await.trim_end(),
        " M README.md"
    );
}
