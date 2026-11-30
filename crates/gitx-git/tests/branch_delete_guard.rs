use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::{fs, path::Path, process::Command, time::Duration};
use tokio_util::sync::CancellationToken;

fn git(path: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(path)
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "{args:?}: {output:?}");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

fn hook(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }
}

#[tokio::test]
async fn packed_branch_deletion_completes_all_git_transactions() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    git(path, &["pack-refs", "--all", "--prune"]);
    let sha = git(path, &["rev-parse", "refs/heads/topic"]);
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(path, "topic", false, &CancellationToken::new())
            .await
            .unwrap(),
        sha
    );
    assert!(git(path, &["for-each-ref", "refs/heads/topic"]).is_empty());
    assert_eq!(git(path, &["rev-parse", "HEAD"]), sha);
}

#[tokio::test]
async fn configured_hook_keeps_input_states_nested_git_and_configuration() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    let name = "topic/中文'branch";
    git(path, &["branch", name]);
    git(path, &["config", "core.hooksPath", "custom hooks'"]);
    let hookpath = path.join("custom hooks'/reference-transaction");
    hook(&hookpath, "#!/bin/sh\ninput=$(cat)\nprintf '%s:%s\\n' \"$1\" \"$input\" >> hook-states\nprintf '%s\\n' \"$GITX_DELETE_GUARD\" >> guard-paths\n[ \"$(git config core.hooksPath)\" = \"custom hooks'\" ] || exit 9\ncase \"$input\" in *refs/heads/topic/*)\n if [ \"$1\" = prepared ]; then\n  git update-ref refs/gitx/qa-hook HEAD || exit 8\n fi\n ;; esac\nexit 0\n");
    let original = fs::read(&hookpath).unwrap();
    let config = fs::read(path.join(".git/config")).unwrap();
    let nested = path.join("nested/dir");
    fs::create_dir_all(&nested).unwrap();
    let sha = git(path, &["rev-parse", "HEAD"]);
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(&nested, name, false, &CancellationToken::new())
            .await
            .unwrap(),
        sha
    );
    assert_eq!(fs::read(&hookpath).unwrap(), original);
    assert_eq!(fs::read(path.join(".git/config")).unwrap(), config);
    assert_eq!(git(path, &["rev-parse", "refs/gitx/qa-hook"]), sha);
    let states = fs::read_to_string(path.join("hook-states")).unwrap();
    assert!(states.contains("prepared:"));
    assert!(states.contains("committed:"));
    assert!(states.contains(&format!("refs/heads/{name}")));
    for guard in fs::read_to_string(path.join("guard-paths"))
        .unwrap()
        .lines()
        .filter(|s| !s.is_empty())
    {
        assert!(
            !Path::new(guard).exists(),
            "temporary guard leaked: {guard}"
        );
    }
}

#[tokio::test]
async fn user_hook_veto_keeps_branch_and_removes_temporary_guard() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    hook(&path.join(".git/hooks/reference-transaction"),"#!/bin/sh\ninput=$(cat)\ncase \"$input\" in *refs/heads/topic)\n printf '%s' \"$GITX_DELETE_GUARD\" > guard-path\n [ \"$1\" != prepared ] || exit 17\n ;; esac\nexit 0\n");
    let sha = git(path, &["rev-parse", "refs/heads/topic"]);
    assert!(GitRunner::new("git")
        .branch_delete(path, "topic", true, &CancellationToken::new())
        .await
        .is_err());
    assert_eq!(git(path, &["rev-parse", "refs/heads/topic"]), sha);
    let guard = fs::read_to_string(path.join("guard-path")).unwrap();
    assert!(!guard.is_empty());
    assert!(!Path::new(&guard).exists());
}

#[tokio::test]
async fn cancelling_prepared_hook_preserves_branch_and_cleans_guard() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    hook(&path.join(".git/hooks/reference-transaction"),"#!/bin/sh\ninput=$(cat)\ncase \"$input\" in *refs/heads/topic)\n if [ \"$1\" = prepared ]; then\n  printf '%s' \"$GITX_DELETE_GUARD\" > guard-wait\n  sleep 30\n fi\n ;; esac\nexit 0\n");
    let sha = git(path, &["rev-parse", "refs/heads/topic"]);
    let cancel = CancellationToken::new();
    let operation_cancel = cancel.clone();
    let cwd = path.to_owned();
    let operation = tokio::spawn(async move {
        GitRunner::new("git")
            .branch_delete(&cwd, "topic", true, &operation_cancel)
            .await
    });
    let started = tokio::time::timeout(Duration::from_secs(15), async {
        while !path.join("guard-wait").exists() {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await;
    cancel.cancel();
    let result = tokio::time::timeout(Duration::from_secs(8), operation)
        .await
        .unwrap()
        .unwrap();
    assert!(started.is_ok(), "hook did not start: {result:?}");
    assert_eq!(result.unwrap_err().code, gitx_core::ErrorCode::Cancelled);
    assert_eq!(git(path, &["rev-parse", "refs/heads/topic"]), sha);
    let guard = fs::read_to_string(path.join("guard-wait")).unwrap();
    assert!(!guard.is_empty());
    assert!(!Path::new(&guard).exists());
}

#[tokio::test]
async fn prepared_source_update_is_blocked_or_preserved_by_aborting_delete() {
    let repo = FixtureBuilder::new().build("linear-history").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    let sha = git(path, &["rev-parse", "refs/heads/topic"]);
    hook(&path.join(".git/hooks/reference-transaction"),"#!/bin/sh\ninput=$(cat)\ncase \"$input\" in *refs/heads/topic)\n if [ \"$1\" = prepared ] && [ ! -f locked-attempt ]; then\n  : > locked-attempt\n  if git update-ref refs/heads/topic HEAD~1 2> locked-error; then\n   printf moved > locked-result\n  else\n   printf blocked > locked-result\n  fi\n fi\n ;; esac\nexit 0\n");
    let result = GitRunner::new("git")
        .branch_delete(path, "topic", true, &CancellationToken::new())
        .await;
    let attempt = fs::read(path.join("locked-result")).unwrap();
    if attempt == b"blocked" {
        assert_eq!(result.unwrap(), sha);
        assert!(fs::read_to_string(path.join("locked-error"))
            .unwrap()
            .contains("cannot lock ref"));
        assert!(git(path, &["for-each-ref", "refs/heads/topic"]).is_empty());
    } else {
        // The files backend's preliminary packed-refs transaction does not lock
        // a loose ref. The post-hook check must reject this changed source.
        assert_eq!(attempt, b"moved");
        assert!(
            result.is_err(),
            "must reject a change made in the user hook: {result:?}"
        );
        assert_eq!(
            git(path, &["rev-parse", "refs/heads/topic"]),
            git(path, &["rev-parse", "HEAD~1"])
        );
    }
    assert_eq!(
        git(
            path,
            &["for-each-ref", "--format=%(objectname)", "refs/gitx/backup"]
        ),
        sha
    );
}

#[tokio::test]
async fn linked_worktree_uses_common_hook_without_changing_either_worktree() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    let parent = tempfile::tempdir().unwrap();
    let linked = parent.path().join("linked");
    git(path, &["branch", "topic"]);
    git(
        path,
        &["worktree", "add", "-b", "linked", linked.to_str().unwrap()],
    );
    hook(&path.join(".git/hooks/reference-transaction"),"#!/bin/sh\ninput=$(cat)\ncase \"$input\" in *refs/heads/topic) printf '%s' \"$1\" > hook-stage ;; esac\nexit 0\n");
    let sha = git(path, &["rev-parse", "HEAD"]);
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(&linked, "topic", false, &CancellationToken::new())
            .await
            .unwrap(),
        sha
    );
    assert_eq!(
        fs::read_to_string(linked.join("hook-stage")).unwrap(),
        "committed"
    );
    assert_eq!(git(path, &["symbolic-ref", "HEAD"]), "refs/heads/main");
    assert_eq!(git(&linked, &["symbolic-ref", "HEAD"]), "refs/heads/linked");
    assert_eq!(git(&linked, &["rev-parse", "HEAD"]), sha);
}

#[tokio::test]
async fn symbolic_branch_deletion_keeps_target_and_configuration() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(
        path,
        &["symbolic-ref", "refs/heads/topic", "refs/heads/main"],
    );
    let sha = git(path, &["rev-parse", "HEAD"]);
    let config = fs::read(path.join(".git/config")).unwrap();
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(path, "topic", true, &CancellationToken::new())
            .await
            .unwrap(),
        sha
    );
    assert!(!path.join(".git/refs/heads/topic").exists());
    assert_eq!(git(path, &["rev-parse", "refs/heads/main"]), sha);
    assert_eq!(fs::read(path.join(".git/config")).unwrap(), config);
}

#[tokio::test]
async fn disabled_user_hooks_do_not_disable_the_deletion_guard() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    git(path, &["config", "core.hooksPath", "/dev/null"]);
    let config = fs::read(path.join(".git/config")).unwrap();
    let sha = git(path, &["rev-parse", "HEAD"]);
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(path, "topic", false, &CancellationToken::new())
            .await
            .unwrap(),
        sha
    );
    assert!(git(path, &["for-each-ref", "refs/heads/topic"]).is_empty());
    assert_eq!(fs::read(path.join(".git/config")).unwrap(), config);
}

#[tokio::test]
async fn guarded_delete_forwards_the_same_branch_hook_events_as_native_git() {
    let mut observed = Vec::new();
    for guarded in [false, true] {
        let repo = FixtureBuilder::new().build("clean").unwrap();
        let path = repo.path();
        git(path, &["branch", "topic"]);
        git(path, &["pack-refs", "--all", "--prune"]);
        hook(&path.join(".git/hooks/reference-transaction"),"#!/bin/sh\nwhile read -r old new ref; do\n if [ \"$ref\" = refs/heads/topic ]; then\n  printf '%s %s %s %s\\n' \"$1\" \"$old\" \"$new\" \"$ref\" >> branch-hook-events\n fi\ndone\nexit 0\n");
        if guarded {
            GitRunner::new("git")
                .branch_delete(path, "topic", true, &CancellationToken::new())
                .await
                .unwrap();
        } else {
            git(path, &["branch", "-D", "topic"]);
        }
        observed.push(fs::read(path.join("branch-hook-events")).unwrap());
    }
    assert!(!observed[0].is_empty());
    assert_eq!(observed[0], observed[1]);
}

#[tokio::test]
async fn nonzero_committed_hook_does_not_turn_success_into_failure() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    git(path, &["pack-refs", "--all", "--prune"]);
    hook(
        &path.join(".git/hooks/reference-transaction"),
        "#!/bin/sh\ncat > /dev/null\n[ \"$1\" != committed ] || exit 17\nexit 0\n",
    );
    let sha = git(path, &["rev-parse", "HEAD"]);
    assert_eq!(
        GitRunner::new("git")
            .branch_delete(path, "topic", true, &CancellationToken::new())
            .await
            .unwrap(),
        sha
    );
    assert!(git(path, &["for-each-ref", "refs/heads/topic"]).is_empty());
}

#[cfg(unix)]
#[tokio::test]
async fn nonexecutable_user_hook_stays_ignored() {
    use std::os::unix::fs::PermissionsExt;
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let path = repo.path();
    git(path, &["branch", "topic"]);
    let file = path.join(".git/hooks/reference-transaction");
    hook(&file, "#!/bin/sh\nexit 13\n");
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(GitRunner::new("git")
        .branch_delete(path, "topic", false, &CancellationToken::new())
        .await
        .is_ok());
    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o644
    );
}
