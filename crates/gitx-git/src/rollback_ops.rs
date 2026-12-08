use crate::{parse_status_porcelain_v2, GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, ErrorCode, FileChangeKind};
use std::path::{Component, Path};
use tokio_util::sync::CancellationToken;

fn refused(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

// A whole-file rollback must never turn a stale file row into recursive deletion.
fn validate_delete_target(cwd: &Path, path: &str) -> Result<(), AppError> {
    crate::resolve_worktree_file(cwd, path)?;
    let mut full = cwd.to_path_buf();
    let mut parts = Path::new(path).components().peekable();
    while let Some(part) = parts.next() {
        let Component::Normal(name) = part else {
            return Err(refused(
                "rollback requires an exact repository-relative file path",
            ));
        };
        if name.to_string_lossy().eq_ignore_ascii_case(".git") {
            return Err(refused("cannot roll back Git metadata"));
        }
        full.push(name);
        match std::fs::symlink_metadata(&full) {
            Ok(meta) => {
                let link = meta.file_type().is_symlink();
                #[cfg(windows)]
                let link = {
                    use std::os::windows::fs::MetadataExt;
                    link || meta.file_attributes() & 0x400 != 0
                };
                if parts.peek().is_some() {
                    if link || !meta.is_dir() {
                        return Err(refused("rollback parent must be a regular directory"));
                    }
                } else if meta.is_dir() || (!meta.is_file() && !link) {
                    return Err(refused("rollback deletion requires a file"));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(AppError::new(ErrorCode::FsError, error.to_string())),
        }
    }
    Ok(())
}

impl GitRunner {
    /// Called only for the exact new-file paths whose deletion the user confirmed.
    /// The command caller holds the repository write permit across all checks.
    pub async fn rollback_new_file(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        validate_delete_target(cwd, path)?;
        let head_entry = self
            .run(
                GitInvocation::new(cwd, ["ls-tree", "-z", "HEAD", "--", path])
                    .git_bin(self.git_bin.clone())
                    .env("GIT_LITERAL_PATHSPECS", "1"),
                cancel,
            )
            .await;
        match head_entry {
            Ok(out) if out.stdout.is_empty() => {}
            Ok(_) => {
                return Err(refused(
                    "file is now present in HEAD; refresh and review rollback",
                ))
            }
            Err(error)
                if error.exit_code == Some(128) && self.head_is_unborn(cwd, cancel).await? => {}
            Err(error) => return Err(error),
        }
        let status = self
            .run(
                GitInvocation::new(
                    cwd,
                    ["status", "--porcelain=v2", "-z", "--untracked-files=all"],
                )
                .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
        let snapshot = parse_status_porcelain_v2(&status.stdout, "", 0);
        let file = snapshot
            .files
            .iter()
            .find(|file| file.path == path)
            .ok_or_else(|| refused("new file status changed; refresh and review rollback"))?;
        if file.orig_path.is_some()
            || matches!(file.kind, FileChangeKind::Unmerged)
            || !(matches!(file.kind, FileChangeKind::Untracked)
                || file.index_status == "A"
                || file.worktree_status == "A")
        {
            return Err(refused(
                "file is no longer a new file; refresh and review rollback",
            ));
        }
        validate_delete_target(cwd, path)?;
        // Git rm obtains index.lock before removing staged additions, including
        // AM/AD and unborn repositories. Git clean handles only the selected
        // untracked file; neither command is recursive or uses a wildcard pathspec.
        let args = if matches!(file.kind, FileChangeKind::Untracked) {
            vec!["clean", "-f", "--", path]
        } else {
            vec!["rm", "-f", "--", path]
        };
        self.run(
            GitInvocation::new(cwd, args)
                .kind(OpKind::Write)
                .git_bin(self.git_bin.clone())
                .env("GIT_LITERAL_PATHSPECS", "1"),
            cancel,
        )
        .await?;
        match std::fs::symlink_metadata(cwd.join(path)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(AppError::new(ErrorCode::FsError, error.to_string())),
            Ok(_) => Err(refused(
                "new file was not deleted; refresh and retry rollback",
            )),
        }
    }
}
