use gitx_core::{CommitOptions, ErrorCode};
use gitx_git::{GitInvocation, GitRunner};
use gitx_testkit::{FixtureBuilder, FixtureRepo};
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

async fn history() -> FixtureRepo {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    fs::write(cwd.join("target.txt"), "original\n").unwrap();
    git(cwd, &["add", "target.txt"]).await;
    git(
        cwd,
        &["commit", "-m", "Target subject", "-m", "Target body"],
    )
    .await;
    fs::write(cwd.join("later.txt"), "descendant\n").unwrap();
    git(cwd, &["add", "later.txt"]).await;
    git(
        cwd,
        &["commit", "-m", "Follow-up subject", "-m", "Follow-up body"],
    )
    .await;
    repo
}

#[tokio::test]
async fn replays_exact_selection_and_preserves_unrelated_index_worktree_and_metadata() {
    let repo = history().await;
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let candidates = runner.commit_amend_targets(cwd, &cancel).await.unwrap();
    assert_eq!(candidates[0].message, "Target subject\n\nTarget body");
    assert_eq!(candidates[0].subject, "Target subject");
    assert!(candidates.len() > 1);
    let head = git(cwd, &["rev-parse", "HEAD"]).await;
    let descendant = git(
        cwd,
        &["show", "-s", "--format=%an <%ae> %aI %cn <%ce> %cI%n%B"],
    )
    .await;
    fs::write(cwd.join("target.txt"), "included\n").unwrap();
    fs::write(cwd.join("README.md"), "staged\n").unwrap();
    git(cwd, &["add", "README.md"]).await;
    fs::write(cwd.join("README.md"), "unstaged\n").unwrap();
    fs::write(cwd.join("untracked.txt"), "untracked\n").unwrap();
    let options = CommitOptions {
        amend_target: Some(candidates[0].target.clone()),
        author: Some("Test Writer <writer@example.invalid>".into()),
        author_date: Some("2005-04-03T02:01:00+00:00".into()),
        sign_off: true,
        ..Default::default()
    };
    let index_path = runner.git_dir(cwd, &cancel).await.unwrap().join("index");
    let original_index = fs::read(&index_path).unwrap();
    runner
        .commit_create_with_options(
            cwd,
            "Checks",
            true,
            true,
            Some(&["target.txt".into()]),
            None,
            &CommitOptions {
                checks_only: true,
                ..options.clone()
            },
            &cancel,
        )
        .await
        .unwrap();
    assert_eq!(fs::read(&index_path).unwrap(), original_index);
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]).await, head);
    let result = runner
        .commit_create_with_options(
            cwd,
            "Amended target\n\nNew body",
            true,
            false,
            Some(&["target.txt".into()]),
            None,
            &options,
            &cancel,
        )
        .await
        .unwrap();
    assert!(result.amended && result.warning.is_none(), "{result:?}");
    assert_ne!(result.sha, head.trim());
    assert_eq!(
        git(
            cwd,
            &["show", "-s", "--format=%an <%ae> %aI %cn <%ce> %cI%n%B"]
        )
        .await,
        descendant
    );
    assert_eq!(git(cwd, &["show", "HEAD~:target.txt"]).await, "included\n");
    assert_eq!(git(cwd, &["show", "HEAD:later.txt"]).await, "descendant\n");
    assert_eq!(git(cwd, &["show", ":README.md"]).await, "staged\n");
    assert_eq!(
        git(cwd, &["diff", "--cached", "--name-only"]).await,
        "README.md\n"
    );
    assert_eq!(
        fs::read_to_string(cwd.join("README.md")).unwrap(),
        "unstaged\n"
    );
    assert_eq!(
        fs::read_to_string(cwd.join("untracked.txt")).unwrap(),
        "untracked\n"
    );
    let author = git(cwd, &["show", "-s", "--format=%an <%ae>%n%aI%n%B", "HEAD~"]).await;
    assert!(author.starts_with("Test Writer <writer@example.invalid>\n2005-04-03T02:01:00+00:00\nAmended target\n\nNew body"), "{author}");
    assert!(author.contains("\nSigned-off-by: "));
}

#[tokio::test]
async fn stale_snapshot_and_published_target_do_not_change_the_index_or_tip() {
    let repo = history().await;
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let candidate = runner
        .commit_amend_targets(cwd, &cancel)
        .await
        .unwrap()
        .remove(0);
    let options = CommitOptions {
        amend_target: Some(candidate.target.clone()),
        ..Default::default()
    };
    let head = git(cwd, &["rev-parse", "HEAD"]).await;
    let branch = git(cwd, &["branch", "--show-current"]).await;
    git(cwd, &["checkout", "-b", "other"]).await;
    let index_path = runner.git_dir(cwd, &cancel).await.unwrap().join("index");
    let original_index = fs::read(&index_path).unwrap();
    let result = runner
        .commit_create_with_options(
            cwd,
            "do not rewrite",
            true,
            true,
            None,
            None,
            &options,
            &cancel,
        )
        .await
        .unwrap_err();
    assert_eq!(result.code, ErrorCode::InvalidArgument);
    assert!(result.message.contains("HEAD changed"));
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]).await, head);
    assert_eq!(fs::read(&index_path).unwrap(), original_index);
    git(cwd, &["checkout", branch.trim()]).await;
    git(
        cwd,
        &[
            "update-ref",
            "refs/remotes/origin/main",
            &candidate.target.oid,
        ],
    )
    .await;
    assert!(runner
        .commit_amend_targets(cwd, &cancel)
        .await
        .unwrap()
        .is_empty());
    let result = runner
        .commit_create_with_options(
            cwd,
            "do not rewrite",
            true,
            true,
            None,
            None,
            &options,
            &cancel,
        )
        .await
        .unwrap_err();
    assert!(result.message.contains("published"));
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]).await, head);
}

#[tokio::test]
async fn conflict_leaves_head_index_and_worktree_intact() {
    let repo = history().await;
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    fs::write(cwd.join("target.txt"), "later edit\n").unwrap();
    git(cwd, &["add", "target.txt"]).await;
    git(cwd, &["commit", "--amend", "--no-edit"]).await;
    let mut target = runner
        .commit_amend_targets(cwd, &cancel)
        .await
        .unwrap()
        .remove(0)
        .target;
    target.use_staged = true;
    fs::write(cwd.join("target.txt"), "staged amendment\n").unwrap();
    git(cwd, &["add", "target.txt"]).await;
    fs::write(cwd.join("target.txt"), "unstaged amendment\n").unwrap();
    let path = runner.git_dir(cwd, &cancel).await.unwrap().join("index");
    let original_index = fs::read(&path).unwrap();
    let head = git(cwd, &["rev-parse", "HEAD"]).await;
    let options = CommitOptions {
        amend_target: Some(target),
        ..Default::default()
    };
    let error = runner
        .commit_create_with_options(cwd, "try amend", true, true, None, None, &options, &cancel)
        .await
        .unwrap_err();
    assert!(error.message.contains("conflicts"), "{error:?}");
    assert_eq!(git(cwd, &["rev-parse", "HEAD"]).await, head);
    assert_eq!(fs::read(&path).unwrap(), original_index);
    assert_eq!(
        fs::read_to_string(cwd.join("target.txt")).unwrap(),
        "unstaged amendment\n"
    );
}

#[tokio::test]
async fn staged_amend_leaves_newer_worktree_edits_untouched() {
    let repo = history().await;
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let mut target = runner
        .commit_amend_targets(cwd, &cancel)
        .await
        .unwrap()
        .remove(0)
        .target;
    target.use_staged = true;
    fs::write(cwd.join("target.txt"), "staged amendment\n").unwrap();
    git(cwd, &["add", "target.txt"]).await;
    fs::write(cwd.join("target.txt"), "unstaged amendment\n").unwrap();
    let options = CommitOptions {
        amend_target: Some(target),
        ..Default::default()
    };
    let result = runner
        .commit_create_with_options(
            cwd,
            "staged amend",
            true,
            true,
            None,
            None,
            &options,
            &cancel,
        )
        .await
        .unwrap();
    assert!(result.warning.is_none());
    assert_eq!(
        git(cwd, &["show", "HEAD~:target.txt"]).await,
        "staged amendment\n"
    );
    assert!(git(cwd, &["diff", "--cached", "--name-only"])
        .await
        .is_empty());
    assert_eq!(
        fs::read_to_string(cwd.join("target.txt")).unwrap(),
        "unstaged amendment\n"
    );
}

#[tokio::test]
async fn selected_lines_go_into_older_commit_and_others_remain_unstaged() {
    let repo = history().await;
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let target = runner
        .commit_amend_targets(cwd, &cancel)
        .await
        .unwrap()
        .remove(0)
        .target;
    fs::write(
        cwd.join("target.txt"),
        "original\ninclude this\nleave this\n",
    )
    .unwrap();
    let options = CommitOptions {
        amend_target: Some(target),
        ..Default::default()
    };
    let result = runner
        .commit_create_with_options(
            cwd,
            "partial amend",
            true,
            true,
            None,
            Some(&[gitx_core::PartialFileSelection {
                path: "target.txt".into(),
                selected_lines: vec![2],
            }]),
            &options,
            &cancel,
        )
        .await
        .unwrap();
    assert_eq!(result.subject, "partial amend");
    assert_eq!(
        git(cwd, &["show", "HEAD~:target.txt"]).await,
        "original\ninclude this\n"
    );
    assert_eq!(
        fs::read_to_string(cwd.join("target.txt")).unwrap(),
        "original\ninclude this\nleave this\n"
    );
    assert_eq!(git(cwd, &["diff", "--name-only"]).await, "target.txt\n");
    assert_eq!(git(cwd, &["diff", "--cached", "--name-only"]).await, "");
}
