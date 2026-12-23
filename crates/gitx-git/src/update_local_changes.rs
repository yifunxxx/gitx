//! Update Project's automatic save/restore. Never pop an unrelated user stash.
use crate::{GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, ErrorCode, RepoOpKind};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio_util::sync::CancellationToken;

static SAVE_ID: AtomicU64 = AtomicU64::new(0);

const MESSAGE_PREFIX: &str = "gitx: Update Project ";

#[derive(Serialize, Deserialize)]
struct UpdateStashMarker {
    sha: String,
    message: String,
    #[serde(default)]
    phase: UpdateStashPhase,
}

#[derive(Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum UpdateStashPhase {
    /// Saved before merge/rebase/reset; not yet applied.
    #[default]
    Saved,
    // Only resume confirmed pauses. A legacy Saved marker may already have
    // been applied manually, or be left behind by an interrupted application.
    Paused {
        operation: String,
        branch: String,
        original: String,
        upstream: String,
    },
    /// `stash apply` conflicted; worktree already has the restore attempt.
    /// Drop once conflicts are cleared (IDEA Update Project behavior).
    AppliedNeedsDrop,
    /// Never drop automatically when the restore could not be verified.
    RecoveryRequired,
}

fn save_marker(path: &Path, marker: &UpdateStashMarker) -> Result<(), AppError> {
    let bytes = serde_json::to_vec(marker)
        .map_err(|error| AppError::new(ErrorCode::Internal, error.to_string()))?;
    let parent = path
        .parent()
        .ok_or_else(|| AppError::new(ErrorCode::FsError, "missing gitx directory"))?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::new(ErrorCode::FsError, error.to_string()))?;
    let mut file = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| AppError::new(ErrorCode::FsError, error.to_string()))?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|error| AppError::new(ErrorCode::FsError, error.to_string()))?;
    file.persist(path)
        .map_err(|error| AppError::new(ErrorCode::FsError, error.error.to_string()))?;
    Ok(())
}

impl GitRunner {
    async fn update_stash_marker_path(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<PathBuf, AppError> {
        Ok(self
            .git_dir(cwd, cancel)
            .await?
            .join("gitx/update-project-stash.json"))
    }

    async fn read_update_stash_marker(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<Option<(PathBuf, UpdateStashMarker)>, AppError> {
        let path = self.update_stash_marker_path(cwd, cancel).await?;
        match fs::read(&path) {
            Ok(bytes) => {
                let marker = serde_json::from_slice(&bytes)
                    .map_err(|error| AppError::new(ErrorCode::FsError, error.to_string()))?;
                Ok(Some((path, marker)))
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(AppError::new(ErrorCode::FsError, error.to_string())),
        }
    }

    /// Drop an Update Project stash that was already applied with conflicts once
    /// the index is clean. Never touches user stashes or unapplied Saved markers.
    pub async fn finish_update_project_stash(
        &self,
        cwd: &Path,
        _cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        let recovery = CancellationToken::new();
        let Some((path, marker)) = self.read_update_stash_marker(cwd, &recovery).await? else {
            return Ok(());
        };
        if marker.phase != UpdateStashPhase::AppliedNeedsDrop {
            return Ok(());
        }
        if !self.unmerged_paths(cwd, &recovery).await?.is_empty() {
            return Ok(());
        }
        let still_present = self
            .stash_list(cwd, &recovery)
            .await?
            .iter()
            .any(|entry| entry.sha == marker.sha);
        if still_present {
            self.stash_drop(cwd, &marker.sha, &recovery).await.map_err(|mut error| {
                error.message = format!(
                    "Conflicts are resolved, but the Update Project stash ({}) could not be removed. {}",
                    marker.sha, error.message
                );
                error
            })?;
        }
        let _ = fs::remove_file(path);
        Ok(())
    }

    pub(crate) async fn resume_update_stash(
        &self,
        cwd: &Path,
        completed: &str,
    ) -> Result<(), AppError> {
        let token = CancellationToken::new();
        let Some((path, marker)) = self.read_update_stash_marker(cwd, &token).await? else {
            return Ok(());
        };
        let UpdateStashPhase::Paused {
            operation,
            branch,
            original,
            upstream,
        } = &marker.phase
        else {
            return Ok(());
        };
        if operation != completed || !marker.message.starts_with(MESSAGE_PREFIX) {
            return Ok(());
        }
        let state = self.repo_op_state_raw(cwd, &token).await?;
        if state.kind != RepoOpKind::Normal
            || state.conflict_count != 0
            || state.head_branch.as_ref() != Some(branch)
        {
            return Ok(());
        }
        let head = self.rev_parse_public(cwd, "HEAD", &token).await?;
        if head != *original {
            if operation == "merge" {
                if self
                    .rev_parse_public(cwd, "HEAD^1", &token)
                    .await
                    .as_ref()
                    .ok()
                    != Some(original)
                    || self
                        .rev_parse_public(cwd, "HEAD^2", &token)
                        .await
                        .as_ref()
                        .ok()
                        != Some(upstream)
                {
                    return Ok(());
                }
            } else if self
                .run(
                    GitInvocation::new(cwd, ["merge-base", "--is-ancestor", upstream, "HEAD"]),
                    &token,
                )
                .await
                .is_err()
            {
                return Ok(());
            }
        }
        let saved = self.stash_list(cwd, &token).await?;
        if !saved
            .iter()
            .any(|s| s.sha == marker.sha && s.message.ends_with(&format!(": {}", marker.message)))
        {
            return Ok(());
        }
        self.restore_update_changes(cwd, &marker.sha, &path, &marker.message, true, &token)
            .await
    }

    pub(crate) async fn update_preserving_changes(
        &self,
        cwd: &Path,
        args: &[&str],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "Update cancelled"));
        }
        // Finish each save/restore even if the update is cancelled. A cancelled
        // token must not interrupt recovery after files have left the worktree.
        let recovery = CancellationToken::new();
        let message = format!(
            "{MESSAGE_PREFIX}{}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos(),
            SAVE_ID.fetch_add(1, Ordering::Relaxed)
        );
        // Like OpenIDEA, leave files Git does not track in place. Recreating an
        // untracked project file during an update must not abort tracked restore.
        let saved = match self
            .stash_create(cwd, &message, false, false, None, &recovery)
            .await
        {
            Ok(()) => true,
            Err(error) if error.code == ErrorCode::NothingToCommit => false,
            Err(mut error) => {
                // A failed stash may still have saved a recovery copy. Do not
                // apply it over a partially cleaned worktree or run the update.
                error.message = format!("Could not save local changes; update was not started. Check Stash for '{message}'. {}", error.message);
                return Err(error);
            }
        };
        let stash = if saved {
            let entry = self.stash_list(cwd, &recovery).await?.into_iter()
                .find(|entry| entry.message.ends_with(&format!(": {message}")))
                .ok_or_else(|| AppError::new(ErrorCode::StashFailed,
                    format!("Cannot identify saved local changes '{message}'. Update was not started; check Stash.")))?;
            let marker_path = self.update_stash_marker_path(cwd, &recovery).await?;
            save_marker(
                &marker_path,
                &UpdateStashMarker {
                    sha: entry.sha.clone(),
                    message: message.clone(),
                    phase: UpdateStashPhase::Saved,
                },
            )?;
            Some((entry, marker_path))
        } else {
            None
        };
        let result = self
            .run(
                GitInvocation::new(cwd, args.iter().copied())
                    .kind(OpKind::Write)
                    .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await;
        let result = result.map_err(|mut error| {
            let stderr = error.git_stderr.as_deref().unwrap_or(&error.message);
            if stderr.contains("untracked working tree files would be overwritten")
                || stderr.contains("Untracked working tree file")
                || error.code == ErrorCode::UntrackedWouldBeOverwritten
            {
                error.code = ErrorCode::UntrackedWouldBeOverwritten;
                error.message = format!("Incoming changes would overwrite an untracked file. Move it to a safe location, then run Update Project again.
{stderr}");
            }
            error
        });
        let Some((stash, marker_path)) = stash else {
            return result.map(|_| ());
        };

        if let Err(mut error) = result {
            // Conflicting merge/rebase must be resolved or aborted before local
            // changes can be restored. Leave the exact saved object accessible.
            let state = self.repo_op_state_raw(cwd, &recovery).await?;
            if state.kind != RepoOpKind::Normal || state.conflict_count != 0 {
                let operation = match state.kind {
                    RepoOpKind::Merge => Some("merge"),
                    RepoOpKind::Rebase => Some("rebase"),
                    _ => None,
                };
                if let (Some(operation), Some(branch)) = (operation, state.head_branch) {
                    let original = self
                        .rev_parse_public(cwd, &format!("{}^1", stash.sha), &recovery)
                        .await?;
                    let upstream = self
                        .rev_parse_public(cwd, &format!("{branch}@{{u}}"), &recovery)
                        .await?;
                    save_marker(
                        &marker_path,
                        &UpdateStashMarker {
                            sha: stash.sha.clone(),
                            message: message.clone(),
                            phase: UpdateStashPhase::Paused {
                                operation: operation.into(),
                                branch,
                                original,
                                upstream,
                            },
                        },
                    )?;
                    if state.conflict_count > 0 {
                        error.code = ErrorCode::MergeConflict;
                        error.args =
                            Some(serde_json::json!({"updatePaused":true,"stash":stash.sha}));
                    }
                    error.message = format!("{} Local changes are saved in Stash ({}). Gitx will restore them when you finish or abort the update in Gitx.",error.message,stash.sha);
                } else {
                    error.message = format!(
                        "{} Local changes remain in Stash ({}).",
                        error.message, stash.sha
                    );
                }
                return Err(error);
            }
            if let Err(restore) = self
                .restore_update_changes(cwd, &stash.sha, &marker_path, &message, false, &recovery)
                .await
            {
                error.message = format!("{} {}", error.message, restore.message);
            }
            return Err(error);
        }
        self.restore_update_changes(cwd, &stash.sha, &marker_path, &message, true, &recovery)
            .await
    }

    /// The --index path first applies the staged patch without a three-way
    /// merge. Check that step before touching the real worktree, then use an
    /// isolated index to merge staged content when the patch context changed.
    async fn check_update_index(
        &self,
        cwd: &Path,
        sha: &str,
        cancel: &CancellationToken,
    ) -> Result<IndexRestore, AppError> {
        let git = |args: &[&str]| GitInvocation::new(cwd, args.iter().copied());
        let patch = self
            .run(
                git(&[
                    "diff",
                    "--binary",
                    "--full-index",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-renames",
                    "--src-prefix=a/",
                    "--dst-prefix=b/",
                    &format!("{sha}^1"),
                    &format!("{sha}^2"),
                    "--",
                ]),
                cancel,
            )
            .await?
            .stdout;
        if patch.is_empty()
            || self
                .run(
                    git(&["apply", "--cached", "--check", "--whitespace=nowarn", "-"])
                        .stdin(patch.clone()),
                    cancel,
                )
                .await
                .is_ok()
        {
            return Ok(IndexRestore::Direct);
        }

        // Until the WSL runner can guarantee an isolated GIT_INDEX_FILE, do
        // not run the temporary-index commands against its real index.
        if self.validate_partial_commit_backend(cwd).is_err() {
            return Ok(IndexRestore::Unstaged);
        }
        let git_dir = self.git_dir(cwd, cancel).await?;
        let dir = tempfile::tempdir_in(git_dir)
            .map_err(|error| AppError::new(ErrorCode::FsError, error.to_string()))?;
        let git_index = self.path_for_git_shell(cwd, &dir.path().join("index"))?;
        let private = |args: &[&str]| git(args).env("GIT_INDEX_FILE", &git_index);
        let before = self.run(git(&["write-tree"]), cancel).await?.stdout;
        let before = String::from_utf8_lossy(&before).trim().to_owned();
        self.run(private(&["read-tree", &before]), cancel).await?;
        if self
            .run(
                private(&["apply", "--cached", "--3way", "--whitespace=nowarn", "-"]).stdin(patch),
                cancel,
            )
            .await
            .is_err()
        {
            return Ok(IndexRestore::Unstaged);
        }
        let merged = self.run(private(&["write-tree"]), cancel).await?.stdout;
        let merged = String::from_utf8_lossy(&merged).trim().to_owned();
        Ok(IndexRestore::Merged { before, merged })
    }

    async fn restore_update_changes(
        &self,
        cwd: &Path,
        sha: &str,
        marker_path: &Path,
        message: &str,
        updated: bool,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        let mark = |phase| {
            save_marker(
                marker_path,
                &UpdateStashMarker {
                    sha: sha.into(),
                    message: message.into(),
                    phase,
                },
            )
        };
        let index = if updated {
            self.check_update_index(cwd, sha, cancel)
                .await
                .unwrap_or(IndexRestore::Unstaged)
        } else {
            IndexRestore::Direct
        };
        // Persist before writing the worktree, including a crash during apply.
        mark(UpdateStashPhase::RecoveryRequired)?;
        // Never replay a failed application; Git may have already changed files.
        if let Err(mut error) = self
            .stash_apply(cwd, sha, matches!(index, IndexRestore::Direct), cancel)
            .await
        {
            let conflicts = self.unmerged_paths(cwd, cancel).await;
            if conflicts.as_ref().is_ok_and(|paths| !paths.is_empty()) {
                let _ = mark(UpdateStashPhase::AppliedNeedsDrop);
                error.code = ErrorCode::MergeConflict;
                error.args = Some(serde_json::json!({"updateRestoreConflict": true, "stash": sha}));
                error.message = format!("Resolve the conflicts between the update and your local changes. The original changes are saved in Stash ({sha}) until conflicts are resolved.");
            } else {
                let _ = mark(UpdateStashPhase::RecoveryRequired);
                error.message = format!("Could not restore all local changes after Update Project. The original changes are still in Stash ({sha}). {}", error.message);
            }
            return Err(error);
        }
        let index_result = match index {
            IndexRestore::Direct => Ok(()),
            IndexRestore::Merged { before, merged } if before == merged => Ok(()),
            IndexRestore::Merged { before, merged } => self
                .run(
                    GitInvocation::new(cwd, ["read-tree", "-m", "-i", &before, &merged])
                        .kind(OpKind::Write),
                    cancel,
                )
                .await
                .map(|_| ()),
            IndexRestore::Unstaged => Err(AppError::new(
                ErrorCode::StashFailed,
                "Saved staged changes could not be merged separately.",
            )),
        };
        if let Err(mut error) = index_result {
            let _ = mark(UpdateStashPhase::RecoveryRequired);
            error.message = format!("Local files were restored, but their staged state could not be restored. The original staged changes remain in Stash ({sha}). {}", error.message);
            return Err(error);
        }
        match self.stash_drop(cwd, sha, cancel).await {
            Ok(()) => {
                let _ = fs::remove_file(marker_path);
                Ok(())
            }
            Err(mut error) => {
                let _ = mark(UpdateStashPhase::AppliedNeedsDrop);
                error.message = format!("Local changes were restored, but the saved copy remains in Stash ({sha}); do not apply it again. {}", error.message);
                Err(error)
            }
        }
    }
}

enum IndexRestore {
    Direct,
    Merged { before: String, merged: String },
    Unstaged,
}

#[cfg(test)]
mod tests {
    use super::*;
    use gitx_testkit::FixtureBuilder;

    #[tokio::test]
    async fn failed_command_restores_saved_changes() {
        let repo = FixtureBuilder::new().build("clean").unwrap();
        let runner = GitRunner::new("git");
        let token = CancellationToken::new();
        runner
            .run(
                GitInvocation::new(repo.path(), ["config", "core.autocrlf", "false"]),
                &token,
            )
            .await
            .unwrap();
        std::fs::write(repo.path().join("README.md"), "local draft\n").unwrap();
        assert!(runner
            .update_preserving_changes(repo.path(), &["not-a-git-command"], &token)
            .await
            .is_err());
        assert_eq!(
            std::fs::read_to_string(repo.path().join("README.md")).unwrap(),
            "local draft\n"
        );
        assert!(runner
            .stash_list(repo.path(), &token)
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn cancellation_after_save_still_restores_changes() {
        let repo = FixtureBuilder::new().build("clean").unwrap();
        let runner = GitRunner::new("git");
        let token = CancellationToken::new();
        runner
            .run(
                GitInvocation::new(repo.path(), ["config", "core.autocrlf", "false"]),
                &token,
            )
            .await
            .unwrap();
        std::fs::write(repo.path().join("README.md"), "cancelled draft\n").unwrap();
        let marker = repo.path().join(".git/update-started");
        let interrupt = async {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while !marker.exists() && std::time::Instant::now() < deadline {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
            token.cancel();
            assert!(
                marker.exists(),
                "operation must have started after saving changes"
            );
        };
        let (result, _) = tokio::join!(
            runner.update_preserving_changes(
                repo.path(),
                &[
                    "-c",
                    "alias.wait-for-cancel=!echo ready > .git/update-started; sleep 30",
                    "wait-for-cancel"
                ],
                &token
            ),
            interrupt
        );
        assert_eq!(result.unwrap_err().code, ErrorCode::Cancelled);
        assert_eq!(
            std::fs::read_to_string(repo.path().join("README.md")).unwrap(),
            "cancelled draft\n"
        );
        assert!(runner
            .stash_list(repo.path(), &CancellationToken::new())
            .await
            .unwrap()
            .is_empty());
    }
}
