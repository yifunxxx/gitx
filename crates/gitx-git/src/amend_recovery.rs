use crate::{ops::CommitIndexLock, partial_commit::index_bytes, GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, CommitResult, ErrorCode, RewriteHead};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const LIMIT: usize = 32 * 1024 * 1024;
type Entries = BTreeMap<Vec<u8>, Vec<Vec<u8>>>;

pub(crate) struct PreparedAmend<'a> {
    pub head: &'a RewriteHead,
    pub subject: String,
    pub tree: &'a str,
    pub commit: Vec<u8>,
    pub original_index: &'a Path,
    pub result_index: &'a Path,
}

struct Recovery {
    cwd: PathBuf,
    dir: PathBuf,
    head: RewriteHead,
    subject: String,
    sha: String,
    paths: BTreeSet<Vec<u8>>,
    before: Entries,
    after: Entries,
    expires: Instant,
}

// Tokens only authorize a prepared object held by this app, never an OID
// provided by the caller. Bound storage and invalidate older offers per worktree.
static RECOVERIES: Mutex<Vec<(Uuid, Recovery)>> = Mutex::new(Vec::new());

fn stale() -> AppError {
    AppError::new(
        ErrorCode::InvalidArgument,
        "The prepared amendment is no longer current. Review your changes and try again.",
    )
}

fn io(error: std::io::Error) -> AppError {
    AppError::new(ErrorCode::FsError, error.to_string())
}

fn key(path: &[u8]) -> Vec<u8> {
    // Guard both spellings even on case-insensitive worktrees.
    match std::str::from_utf8(path) {
        Ok(path) => path.to_lowercase().into_bytes(),
        Err(_) => path.to_ascii_lowercase(),
    }
}

fn paths_z(data: &[u8]) -> impl Iterator<Item = &[u8]> {
    data.split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
}

fn parents(path: &[u8]) -> impl Iterator<Item = &[u8]> {
    path.iter()
        .enumerate()
        .filter_map(move |(i, byte)| (*byte == b'/').then_some(&path[..i]))
}

fn scope(entries: Entries, paths: &BTreeSet<Vec<u8>>) -> Entries {
    let ancestors: BTreeSet<_> = paths.iter().flat_map(|path| parents(path)).collect();
    entries
        .into_iter()
        .filter(|(path, _)| {
            paths.contains(path)
                || ancestors.contains(path.as_slice())
                || parents(path).any(|p| paths.contains(p))
        })
        .collect()
}

fn entry_path(entry: &[u8]) -> Result<&[u8], AppError> {
    entry
        .iter()
        .position(|byte| *byte == b'\t')
        .map(|offset| &entry[offset + 1..])
        .ok_or_else(stale)
}

impl Recovery {
    fn index_delta(&self) -> Result<Vec<u8>, AppError> {
        let zero = format!("0 {}\t", "0".repeat(self.head.oid.len()));
        let mut delta = Vec::new();
        for (key, entries) in &self.before {
            if self.after.get(key) != Some(entries) {
                for entry in entries {
                    delta.extend_from_slice(zero.as_bytes());
                    delta.extend_from_slice(entry_path(entry)?);
                    delta.push(0);
                }
            }
        }
        for (key, entries) in &self.after {
            if self.before.get(key) != Some(entries) {
                for entry in entries {
                    // A changed skip-worktree/assume-unchanged/unmerged entry
                    // is not safe to recreate via index-info.
                    delta.extend_from_slice(entry.strip_prefix(b"H ").ok_or_else(stale)?);
                    delta.push(0);
                }
            }
        }
        Ok(delta)
    }
}

impl GitRunner {
    async fn recoverable_entries(
        &self,
        cwd: &Path,
        index: &Path,
        cancel: &CancellationToken,
    ) -> Result<Entries, AppError> {
        let out = self
            .run(
                GitInvocation::new(cwd, ["ls-files", "-v", "--stage", "-z"])
                    .env("GIT_INDEX_FILE", index.to_string_lossy())
                    .stdout_limit(LIMIT),
                cancel,
            )
            .await?;
        if out.stdout_bytes != out.stdout.len() as u64 {
            return Err(stale());
        }
        let mut entries = Entries::new();
        for entry in paths_z(&out.stdout) {
            entries
                .entry(key(entry_path(entry)?))
                .or_default()
                .push(entry.to_vec());
        }
        Ok(entries)
    }

    pub(crate) async fn prepare_amend_recovery(
        &self,
        cwd: &Path,
        dir: &Path,
        prepared: PreparedAmend<'_>,
        cancel: &CancellationToken,
    ) -> Result<Uuid, AppError> {
        let out = self
            .run(
                GitInvocation::new(
                    cwd,
                    [
                        "diff-tree",
                        "--no-commit-id",
                        "--name-only",
                        "--no-renames",
                        "-r",
                        "-z",
                        &prepared.head.oid,
                        prepared.tree,
                        "--",
                    ],
                )
                .stdout_limit(LIMIT),
                cancel,
            )
            .await?;
        if out.stdout_bytes != out.stdout.len() as u64 {
            return Err(stale());
        }
        let mut paths: BTreeSet<_> = paths_z(&out.stdout).map(key).collect();
        let before = self
            .recoverable_entries(cwd, prepared.original_index, cancel)
            .await?;
        let after = self
            .recoverable_entries(cwd, prepared.result_index, cancel)
            .await?;
        paths.extend(
            before
                .keys()
                .chain(after.keys())
                .filter(|p| before.get(*p) != after.get(*p))
                .cloned(),
        );
        let sha = self
            .run(
                GitInvocation::new(cwd, ["hash-object", "-t", "commit", "-w", "--stdin"])
                    .kind(OpKind::Write)
                    .stdin(prepared.commit),
                cancel,
            )
            .await?;
        let recovery = Recovery {
            cwd: fs::canonicalize(cwd).map_err(io)?,
            dir: fs::canonicalize(dir).map_err(io)?,
            head: prepared.head.clone(),
            subject: prepared.subject,
            sha: String::from_utf8_lossy(&sha.stdout).trim().into(),
            before: scope(before, &paths),
            after: scope(after, &paths),
            paths,
            expires: Instant::now() + Duration::from_secs(600),
        };
        recovery.index_delta()?;
        let mut pending = RECOVERIES.lock().map_err(|_| stale())?;
        pending.retain(|(_, value)| value.expires > Instant::now() && value.dir != recovery.dir);
        if pending.len() >= 4 {
            pending.remove(0);
        }
        let token = Uuid::new_v4();
        pending.push((token, recovery));
        Ok(token)
    }

    pub async fn keep_prepared_amend(
        &self,
        cwd: &Path,
        token: &str,
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        self.validate_partial_commit_backend(cwd)?;
        let token = Uuid::parse_str(token).map_err(|_| stale())?;
        let dir = self.git_dir(cwd, cancel).await?;
        let canonical_dir = fs::canonicalize(&dir).map_err(io)?;
        let canonical_cwd = fs::canonicalize(cwd).map_err(io)?;
        let _lock = CommitIndexLock::acquire(&dir)?;
        let recovery = {
            let mut pending = RECOVERIES.lock().map_err(|_| stale())?;
            let pos = pending
                .iter()
                .position(|(key, value)| {
                    *key == token && value.dir == canonical_dir && value.cwd == canonical_cwd
                })
                .ok_or_else(stale)?;
            pending.remove(pos).1
        };
        crate::amend_ops::ensure_idle(&dir)?;
        if recovery.expires <= Instant::now()
            || self.rewrite_head(cwd, cancel).await? != recovery.head
        {
            return Err(stale());
        }
        let index = dir.join("index");
        let original = index_bytes(&index)?;
        let result = tempfile::NamedTempFile::new_in(dir.join("gitx"))
            .map_err(io)?
            .into_temp_path();
        if let Some(bytes) = &original {
            fs::write(&result, bytes).map_err(io)?;
        } else {
            fs::remove_file(&result).map_err(io)?;
        }
        if scope(
            self.recoverable_entries(cwd, &result, cancel).await?,
            &recovery.paths,
        ) != recovery.before
        {
            return Err(stale());
        }
        let delta = recovery.index_delta()?;
        let write_index = !delta.is_empty();
        if write_index {
            self.run(
                GitInvocation::new(cwd, ["update-index", "-z", "--index-info"])
                    .kind(OpKind::Write)
                    .env("GIT_INDEX_FILE", result.to_string_lossy())
                    .stdin(delta),
                cancel,
            )
            .await?;
            if scope(
                self.recoverable_entries(cwd, &result, cancel).await?,
                &recovery.paths,
            ) != recovery.after
            {
                return Err(stale());
            }
        }
        crate::amend_ops::ensure_idle(&dir)?;
        if self.rewrite_head(cwd, cancel).await? != recovery.head
            || index_bytes(&index)? != original
            || cancel.is_cancelled()
        {
            return Err(stale());
        }
        let reference = recovery.head.symbolic_ref.as_deref().unwrap_or("HEAD");
        let publish = CancellationToken::new();
        let update = |from: &str, to: &str, message: &str| {
            GitInvocation::new(
                cwd,
                [
                    "update-ref",
                    "--no-deref",
                    "-m",
                    message,
                    reference,
                    to,
                    from,
                ],
            )
            .kind(OpKind::Write)
        };
        self.run(
            update(
                &recovery.head.oid,
                &recovery.sha,
                "keep prepared amend commit",
            ),
            &publish,
        )
        .await?;
        if write_index {
            if let Err(error) = result.persist(&index) {
                if self
                    .run(
                        update(
                            &recovery.sha,
                            &recovery.head.oid,
                            "restore after amend index write failed",
                        ),
                        &publish,
                    )
                    .await
                    .is_err()
                {
                    let retained = error.path.to_path_buf();
                    let _ = error.path.keep();
                    return Err(AppError::new(ErrorCode::FsError, format!("Could not update the index or restore the branch. Prepared index retained at {}", retained.display())));
                }
                return Err(io(error.error));
            }
        }
        Ok(CommitResult {
            sha: recovery.sha,
            subject: recovery.subject,
            amended: false,
            warning: None,
        })
    }
}
