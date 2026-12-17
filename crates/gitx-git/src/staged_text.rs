//! Editable snapshots of stage-zero text. New staged blobs bypass worktree filters.
use crate::{
    ops::CommitIndexLock,
    partial_ops::{decode_partial_text, validate_partial_path},
    paths::parse_git_path_output,
    GitInvocation, GitRunner, OpKind,
};
use gitx_core::{AppError, ErrorCode};
use std::{fs, path::Path};
use tokio_util::sync::CancellationToken;

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

fn index_io(error: impl std::fmt::Display) -> AppError {
    AppError::new(
        ErrorCode::FsError,
        format!("Could not update staged version: {error}"),
    )
}

#[derive(PartialEq, Eq)]
struct IndexEntry {
    mode: String,
    oid: String,
}

impl IndexEntry {
    fn version(&self) -> String {
        format!("{}:{}", self.mode, self.oid)
    }
}

impl GitRunner {
    async fn staged_entry(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<IndexEntry, AppError> {
        validate_partial_path(path)?;
        let output = self
            .run(
                GitInvocation::new(
                    cwd,
                    [
                        "--literal-pathspecs",
                        "ls-files",
                        "--stage",
                        "-z",
                        "--",
                        path,
                    ],
                ),
                cancel,
            )
            .await?;
        // Exact file match, not a directory match or one of the unmerged stages.
        let raw = std::str::from_utf8(&output.stdout).unwrap_or_default();
        let Some((meta, name)) = raw.strip_suffix('\0').and_then(|row| row.split_once('\t')) else {
            return Err(invalid("No staged version of this file exists."));
        };
        let mut fields = meta.split_whitespace();
        let (mode, oid, stage) = (fields.next(), fields.next(), fields.next());
        match (mode, oid, stage, fields.next()) {
            (Some(mode @ ("100644" | "100755")), Some(oid), Some("0"), None)
                if name == path
                    && (oid.len() == 40 || oid.len() == 64)
                    && oid.bytes().all(|b| b.is_ascii_hexdigit()) =>
            {
                Ok(IndexEntry {
                    mode: mode.into(),
                    oid: oid.into(),
                })
            }
            _ => Err(invalid(
                "A staged editor requires one regular, non-conflicted file.",
            )),
        }
    }

    async fn read_staged_entry(
        &self,
        cwd: &Path,
        entry: &IndexEntry,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        // Read by object ID: version and text must describe the same snapshot.
        let output = self
            .run(
                GitInvocation::new(cwd, ["cat-file", "blob", &entry.oid])
                    .stdout_limit(gitx_diff::TOO_LARGE_BYTES + 1),
                cancel,
            )
            .await?;
        decode_partial_text(output.stdout)
    }

    pub async fn staged_text(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<(String, String), AppError> {
        let entry = self.staged_entry(cwd, path, cancel).await?;
        Ok((
            self.read_staged_entry(cwd, &entry, cancel).await?,
            entry.version(),
        ))
    }

    pub(crate) async fn lock_staged_index(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<(std::path::PathBuf, CommitIndexLock), AppError> {
        let output = self
            .run(
                GitInvocation::new(cwd, ["rev-parse", "--git-path", "index"]),
                cancel,
            )
            .await?;
        let index = parse_git_path_output(cwd, &output.stdout)?;
        // Other index names would need their own lock path, never the checkout's lock.
        let dir = index
            .parent()
            .filter(|_| index.file_name().is_some_and(|n| n == "index"))
            .ok_or_else(|| invalid("Editing a custom Git index is not supported."))?;
        let lock = CommitIndexLock::acquire(dir)?;
        Ok((index, lock))
    }

    pub async fn save_staged_text(
        &self,
        cwd: &Path,
        path: &str,
        version: &str,
        text: &str,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        self.validate_partial_commit_backend(cwd)
            .map_err(|_| invalid("Editing the staged version requires native Git."))?;
        validate_partial_path(path)?;
        let (index, _lock) = self.lock_staged_index(cwd, cancel).await?;
        self.write_locked_staged_text(cwd, path, &index, version, text, cancel)
            .await
    }

    /// Caller holds the checkout's index lock from snapshot validation to publication.
    pub(crate) async fn write_locked_staged_text(
        &self,
        cwd: &Path,
        path: &str,
        index: &Path,
        version: &str,
        text: &str,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        if text.as_bytes().contains(&0) || text.len() > gitx_diff::TOO_LARGE_BYTES {
            return Err(invalid(
                "Binary or oversized content cannot be saved in the staged editor.",
            ));
        }
        let dir = index.parent().expect("validated index parent");
        let entry = self.staged_entry(cwd, path, cancel).await?;
        if entry.version() != version {
            return Err(invalid(
                "The staged version changed. Reload and review it before saving.",
            ));
        }
        // Do not replace a binary/unknown-encoding blob even if given a valid ID.
        let previous = self.read_staged_entry(cwd, &entry, cancel).await?;
        if previous == text {
            return Ok(entry.version());
        }
        let index_copy = tempfile::Builder::new()
            .prefix("gitx-staged-")
            .tempfile_in(dir)
            .map_err(index_io)?
            .into_temp_path();
        fs::copy(index, &index_copy).map_err(index_io)?;
        // The editor already contains repository blob text, not a worktree form.
        let blob = self
            .run(
                GitInvocation::new(cwd, ["hash-object", "-w", "--stdin", "--no-filters"])
                    .stdin(text.as_bytes())
                    .kind(OpKind::Write),
                cancel,
            )
            .await?;
        let oid = String::from_utf8_lossy(&blob.stdout).trim().to_string();
        let cacheinfo = format!("{},{oid},{path}", entry.mode);
        let private = index_copy
            .to_str()
            .ok_or_else(|| invalid("The Git index path is not UTF-8."))?;
        self.run(
            GitInvocation::new(
                cwd,
                [
                    "-c",
                    "core.splitIndex=false",
                    "update-index",
                    "--cacheinfo",
                    &cacheinfo,
                ],
            )
            .env("GIT_INDEX_FILE", private)
            .kind(OpKind::Write),
            cancel,
        )
        .await?;
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        index_copy.persist(index).map_err(index_io)?;
        Ok(IndexEntry {
            mode: entry.mode,
            oid,
        }
        .version())
    }
}
