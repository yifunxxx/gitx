use crate::runner::{GitInvocation, GitOutput, GitRunner, OpKind};
use gitx_core::{AppError, ErrorCode};
use std::path::Path;
use tokio_util::sync::CancellationToken;

// An alias runs in Git's own shell/environment on Windows, Unix and WSL. The
// arguments are separate argv fields, never interpolated into shell source.
// Capture configuration before the invocation-only hooksPath override so the
// original hook and nested Git commands retain the user's hook configuration.
const DELETE_ALIAS: &str = r#"!f() {
    GITX_DELETE_GUARD=$1
    GITX_DELETE_REF=$4
    GITX_DELETE_SHA=$5
    hook=$(git rev-parse --path-format=absolute --git-path hooks && printf .) || return
    hook=${hook%.}
    GITX_DELETE_ORIGINAL_HOOK=${hook%?}/reference-transaction
    GITX_DELETE_CONFIG_SET=${GIT_CONFIG_PARAMETERS+x}
    GITX_DELETE_CONFIG=${GIT_CONFIG_PARAMETERS-}
    export GITX_DELETE_GUARD GITX_DELETE_REF GITX_DELETE_SHA GITX_DELETE_ORIGINAL_HOOK GITX_DELETE_CONFIG_SET GITX_DELETE_CONFIG
    chmod +x "$1/reference-transaction" || return
    [ -x "$1/reference-transaction" ] || return 1
    git -c core.hooksPath="$1" branch "$2" -- "$3"
}; f"#;

impl GitRunner {
    pub(crate) async fn guarded_branch_delete(
        &self,
        cwd: &Path,
        name: &str,
        force: bool,
        expected: &str,
        cancel: &CancellationToken,
    ) -> Result<GitOutput, AppError> {
        let guard = tempfile::Builder::new()
            .prefix("gitx-ref-delete-")
            .tempdir()
            .map_err(fs_error)?;
        std::fs::write(
            guard.path().join("reference-transaction"),
            include_bytes!("branch_delete_guard.sh"),
        )
        .map_err(fs_error)?;
        let shell_path = self.path_for_git_shell(cwd, guard.path())?;
        let alias = format!("alias.gitx-guarded-branch-delete={DELETE_ALIAS}");
        let reference = format!("refs/heads/{name}");
        let flag = if force { "-D" } else { "-d" };
        let invocation = GitInvocation::new(
            cwd,
            [
                "-c",
                &alias,
                "gitx-guarded-branch-delete",
                &shell_path,
                flag,
                name,
                &reference,
                expected,
            ],
        )
        .kind(OpKind::Write);
        // TempDir remains alive until the whole Git process tree has finished,
        // including cancellation/error cleanup in GitRunner::run.
        self.run(invocation, cancel).await
    }
}

fn fs_error(error: std::io::Error) -> AppError {
    AppError::new(
        ErrorCode::FsError,
        format!("prepare branch deletion guard: {error}"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use gitx_testkit::FixtureBuilder;
    use std::{fs, process::Command};

    fn git(path: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .current_dir(path)
            .args(args)
            .output()
            .unwrap();
        assert!(output.status.success(), "{args:?}: {output:?}");
        String::from_utf8(output.stdout).unwrap().trim().to_owned()
    }

    async fn source_changed_after_last_read(packed: bool, removed: bool) {
        let repo = FixtureBuilder::new().build("linear-history").unwrap();
        let path = repo.path();
        git(path, &["branch", "topic", "HEAD~1"]);
        let expected = git(path, &["rev-parse", "refs/heads/topic"]);
        if removed {
            git(path, &["branch", "-D", "topic"]);
        } else {
            git(path, &["branch", "-f", "topic", "HEAD"]);
        }
        if packed {
            git(path, &["pack-refs", "--all", "--prune"]);
        }
        let refs = git(path, &["show-ref"]);
        let config = fs::read(path.join(".git/config")).unwrap();
        let result = GitRunner::new("git")
            .guarded_branch_delete(path, "topic", true, &expected, &CancellationToken::new())
            .await;
        assert!(result.is_err(), "stale source must survive: {result:?}");
        assert_eq!(git(path, &["show-ref"]), refs);
        assert_eq!(fs::read(path.join(".git/config")).unwrap(), config);
    }

    #[tokio::test]
    async fn changed_branch_is_rejected_under_reference_lock() {
        source_changed_after_last_read(false, false).await;
    }
    #[tokio::test]
    async fn changed_packed_branch_is_rejected_under_reference_lock() {
        source_changed_after_last_read(true, false).await;
    }
    #[tokio::test]
    async fn removed_branch_stays_removed_without_success() {
        source_changed_after_last_read(false, true).await;
    }

    #[tokio::test]
    async fn native_delete_control_ignores_the_previously_read_sha() {
        let repo = FixtureBuilder::new().build("linear-history").unwrap();
        let path = repo.path();
        git(path, &["branch", "topic", "HEAD~1"]);
        let expected = git(path, &["rev-parse", "refs/heads/topic"]);
        git(path, &["branch", "-f", "topic", "HEAD"]);
        let moved = git(path, &["rev-parse", "refs/heads/topic"]);
        assert_ne!(expected, moved);
        // This is the exact unguarded final command used before QA187. It has
        // no argument for the expected SHA and deletes the externally moved ref.
        GitRunner::new("git")
            .run(
                GitInvocation::new(path, ["branch", "-D", "topic"]).kind(OpKind::Write),
                &CancellationToken::new(),
            )
            .await
            .unwrap();
        assert!(git(path, &["for-each-ref", "refs/heads/topic"]).is_empty());
    }
}
