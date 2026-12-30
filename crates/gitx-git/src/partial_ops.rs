//! Partial index edits must preserve blob bytes and reject ambiguous targets.

use crate::{GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, DiffHunk, ErrorCode};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use tokio_util::sync::CancellationToken;

pub(crate) enum PartialSelection<'a> {
    Lines(&'a [u32]),
    Hunks(&'a [u32], Option<&'a [DiffHunk]>),
    StagingBlock(u32, &'a str, &'a str),
}

impl PartialSelection<'_> {
    pub(crate) fn is_empty(&self) -> bool {
        match self {
            Self::Lines(items) | Self::Hunks(items, _) => items.is_empty(),
            Self::StagingBlock(..) => false,
        }
    }

    pub(crate) fn validate(&self, hunks: &[DiffHunk]) -> Result<(), AppError> {
        if let Self::Hunks(_, Some(expected)) = self {
            if *expected != hunks {
                return Err(partial_error(
                    "diff changed since preview; refresh and review the block before retrying",
                ));
            }
        }
        let (items, valid) = match self {
            Self::Hunks(items, _) => (*items, hunks.iter().map(|hunk| hunk.index).collect()),
            Self::StagingBlock(..) => return Ok(()),
            Self::Lines(items) => {
                let mut valid = HashSet::new();
                for hunk in hunks {
                    let mut number = hunk.new_start;
                    for line in &hunk.lines {
                        if line.starts_with('+') {
                            valid.insert(number);
                        }
                        if line.starts_with('+') || line.starts_with(' ') {
                            number += 1;
                        }
                    }
                }
                (*items, valid)
            }
        };
        if items.iter().any(|item| !valid.contains(item)) {
            return Err(partial_error(
                "select existing changed lines or hunks; refresh the diff if the file changed",
            ));
        }
        Ok(())
    }
}

pub(crate) struct PartialBlob {
    pub mode: String,
    pub text: String,
}

pub(crate) fn validate_partial_path(path: &str) -> Result<(), AppError> {
    if path.is_empty()
        || path.contains('\0')
        || Path::new(path).components().any(|part| {
            !matches!(
                part,
                std::path::Component::Normal(_) | std::path::Component::CurDir
            )
        })
    {
        return Err(partial_error(
            "partial changes require a repository-relative file path",
        ));
    }
    Ok(())
}

pub(crate) fn decode_partial_text(bytes: Vec<u8>) -> Result<String, AppError> {
    if bytes.contains(&0) || gitx_diff::too_large(Some(&bytes)) {
        return Err(partial_error(
            "binary or oversized files require whole-file operations",
        ));
    }
    String::from_utf8(bytes)
        .map_err(|_| partial_error("non-UTF-8 files require whole-file operations"))
}

fn partial_error(message: &str) -> AppError {
    AppError::new(ErrorCode::GitCommandFailed, message)
}

pub(crate) fn partial_is_link(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn checked_staging_transfer(
    pair: (&str, &str),
    displayed: (&str, &str),
    block: u32,
    reverse: bool,
) -> Result<String, AppError> {
    if pair != displayed {
        return Err(partial_error(
            "diff changed since preview; refresh and review the block before retrying",
        ));
    }
    gitx_diff::transfer_change_block(pair.0, pair.1, block, reverse)
        .ok_or_else(|| partial_error("select an existing difference block"))
}

fn recheck_partial_worktree(full: &Path, existed: bool, bytes: &[u8]) -> Result<(), AppError> {
    let changed = || partial_error("file changed while preparing rollback; refresh and retry");
    match std::fs::symlink_metadata(full) {
        Err(error) if !existed && error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Ok(meta)
            if existed
                && meta.is_file()
                && !partial_is_link(&meta)
                && !meta.permissions().readonly() =>
        {
            if std::fs::read(full).map_err(|_| changed())? == bytes {
                Ok(())
            } else {
                Err(changed())
            }
        }
        _ => Err(changed()),
    }
}

/// Remove only empty directories created by this rollback if preparation fails.
#[derive(Default)]
struct RestoredParents(Vec<PathBuf>);
impl Drop for RestoredParents {
    fn drop(&mut self) {
        for path in self.0.iter().rev() {
            let _ = std::fs::remove_dir(path);
        }
    }
}

fn prepare_rollback_parents(cwd: &Path, path: &str) -> Result<RestoredParents, AppError> {
    let mut created = RestoredParents::default();
    let mut current = cwd.to_path_buf();
    for component in Path::new(path)
        .parent()
        .into_iter()
        .flat_map(Path::components)
    {
        current.push(component);
        match std::fs::symlink_metadata(&current) {
            Ok(meta) if meta.is_dir() && !partial_is_link(&meta) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                std::fs::create_dir(&current).map_err(|error| {
                    AppError::new(
                        ErrorCode::FsError,
                        format!("restore parent directory: {error}"),
                    )
                })?;
                created.0.push(current.clone());
            }
            _ => return Err(partial_error("rollback parent is not a regular directory")),
        }
    }
    Ok(created)
}

impl GitRunner {
    pub async fn revert_lines(
        &self,
        cwd: &Path,
        path: &str,
        lines: &[u32],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.revert_selection(cwd, path, PartialSelection::Lines(lines), false, cancel)
            .await
    }

    /// Revert exactly a reviewed index/worktree block, including pure deletions.
    pub async fn revert_hunks(
        &self,
        cwd: &Path,
        path: &str,
        hunks: &[u32],
        expected: &[DiffHunk],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.revert_selection(
            cwd,
            path,
            PartialSelection::Hunks(hunks, Some(expected)),
            false,
            cancel,
        )
        .await
    }

    /// Copy reviewed HEAD changes back to the worktree, retaining the index.
    pub async fn revert_hunks_to_head(
        &self,
        cwd: &Path,
        path: &str,
        hunks: &[u32],
        expected: &[DiffHunk],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.revert_selection(
            cwd,
            path,
            PartialSelection::Hunks(hunks, Some(expected)),
            true,
            cancel,
        )
        .await
    }

    pub async fn apply_staging_block(
        &self,
        cwd: &Path,
        path: &str,
        action: gitx_core::StagingBlockAction,
        block: u32,
        displayed: (&str, &str),
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        use gitx_core::StagingBlockAction::*;
        self.validate_partial_commit_backend(cwd)?;
        validate_partial_path(path)?;
        // Keep the index stable through source validation and publication.
        let (index_path, _lock) = self.lock_staged_index(cwd, cancel).await?;
        if action == Revert {
            return self
                .revert_selection(
                    cwd,
                    path,
                    PartialSelection::StagingBlock(block, displayed.0, displayed.1),
                    false,
                    cancel,
                )
                .await;
        }
        let (index, version) = self.staged_text(cwd, path, cancel).await?;
        let (source, reverse) = match action {
            Stage => {
                let mut full = cwd.to_path_buf();
                for component in Path::new(path).components() {
                    full.push(component);
                    let metadata = std::fs::symlink_metadata(&full).map_err(|error| {
                        AppError::new(ErrorCode::FsError, format!("read file metadata: {error}"))
                    })?;
                    if partial_is_link(&metadata) {
                        return Err(partial_error("symlinks require whole-file operations"));
                    }
                }
                if !std::fs::metadata(&full).is_ok_and(|meta| meta.is_file()) {
                    return Err(partial_error("partial changes require a regular file"));
                }
                let data = std::fs::read(full).map_err(|error| {
                    AppError::new(ErrorCode::FsError, format!("read worktree file: {error}"))
                })?;
                (decode_partial_text(data)?, false)
            }
            Unstage => (
                self.partial_head_blob(cwd, path, cancel)
                    .await?
                    .ok_or_else(|| partial_error("This file does not exist in HEAD."))?
                    .text,
                true,
            ),
            Revert => unreachable!(),
        };
        let pair = if reverse {
            (source.as_str(), index.as_str())
        } else {
            (index.as_str(), source.as_str())
        };
        let content = checked_staging_transfer(pair, displayed, block, reverse)?;
        self.write_locked_staged_text(cwd, path, &index_path, &version, &content, cancel)
            .await?;
        Ok(())
    }

    async fn revert_selection(
        &self,
        cwd: &Path,
        path: &str,
        selection: PartialSelection<'_>,
        to_head: bool,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if selection.is_empty() {
            return Ok(());
        }
        validate_partial_path(path)?;
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "cancelled"));
        }
        let full = cwd.join(path);
        // Do not follow a replaced directory/symlink while overwriting a file.
        let mut current = cwd.to_path_buf();
        for component in Path::new(path).components() {
            current.push(component);
            let metadata = match std::fs::symlink_metadata(&current) {
                Ok(metadata) => metadata,
                Err(error)
                    if error.kind() == std::io::ErrorKind::NotFound
                        && matches!(selection, PartialSelection::Hunks(..)) =>
                {
                    continue
                }
                Err(error) => {
                    return Err(AppError::new(
                        ErrorCode::FsError,
                        format!("read path metadata: {error}"),
                    ))
                }
            };
            if partial_is_link(&metadata) {
                return Err(partial_error("symlinks require whole-file operations"));
            }
        }
        let metadata = match std::fs::symlink_metadata(&full) {
            Ok(metadata) => Some(metadata),
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound
                    && matches!(selection, PartialSelection::Hunks(..)) =>
            {
                None
            }
            Err(error) => {
                return Err(AppError::new(
                    ErrorCode::FsError,
                    format!("read file metadata: {error}"),
                ))
            }
        };
        if metadata
            .as_ref()
            .is_some_and(|meta| !meta.is_file() || meta.permissions().readonly())
        {
            return Err(partial_error(
                "partial rollback requires a writable regular file",
            ));
        }
        let work_bytes = if metadata.is_some() {
            std::fs::read(&full).map_err(|error| {
                AppError::new(ErrorCode::FsError, format!("read worktree file: {error}"))
            })?
        } else {
            Vec::new()
        };
        let work_text = decode_partial_text(work_bytes.clone())?;
        // Read the index even for HEAD restores to reject unmerged/special entries.
        let index = self.partial_index_blob(cwd, path, cancel).await?;
        let base = if to_head {
            self.partial_head_blob(cwd, path, cancel).await?
        } else {
            match index {
                Some(blob) => Some(blob),
                None if matches!(selection, PartialSelection::Lines(_)) => {
                    self.partial_head_blob(cwd, path, cancel).await?
                }
                None => None,
            }
        };
        let base_text = base.as_ref().map_or("", |blob| blob.text.as_str());
        let hunks = gitx_diff::compute_hunks(
            Some(base_text),
            Some(&work_text),
            &gitx_diff::DiffComputeOptions::default(),
        );
        selection.validate(&hunks)?;
        let content = match selection {
            PartialSelection::Lines(lines) => {
                gitx_diff::revert_selected_lines_to_base(base_text, &work_text, lines)
            }
            PartialSelection::Hunks(hunks, _) => {
                gitx_diff::apply_unstage_hunks_to_index(base_text, &work_text, hunks)
            }
            PartialSelection::StagingBlock(block, old, new) => {
                if base.is_none() || metadata.is_none() {
                    return Err(partial_error(
                        "Review the staged and local versions before rolling back.",
                    ));
                }
                checked_staging_transfer((base_text, &work_text), (old, new), block, true)?
            }
        };
        if content == work_text {
            return Err(AppError::new(
                ErrorCode::NothingToCommit,
                "no selected changes to roll back",
            ));
        }
        // A missing index side means an added worktree file. Reverting its
        // complete contents restores absence; legacy line rollback keeps a file.
        if content.is_empty() && base.is_none() && matches!(selection, PartialSelection::Hunks(..))
        {
            if cancel.is_cancelled() {
                return Err(AppError::new(ErrorCode::Cancelled, "cancelled"));
            }
            recheck_partial_worktree(&full, metadata.is_some(), &work_bytes)?;
            return std::fs::remove_file(&full).map_err(|error| {
                AppError::new(
                    ErrorCode::FsError,
                    format!("remove reverted addition: {error}"),
                )
            });
        }
        let parent = full.parent().expect("relative file parent");
        let mut created = prepare_rollback_parents(cwd, path)?;
        // Prepare complete content beside the destination. A failed write or
        // rename must leave the original file intact, and cleanup is automatic.
        use std::io::Write;
        let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|error| {
            AppError::new(ErrorCode::FsError, format!("prepare rollback: {error}"))
        })?;
        temporary
            .write_all(content.as_bytes())
            .and_then(|_| match &metadata {
                Some(meta) => temporary.as_file().set_permissions(meta.permissions()),
                None => {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        let mode = if base.as_ref().is_some_and(|blob| blob.mode == "100755") {
                            0o755
                        } else {
                            0o644
                        };
                        temporary
                            .as_file()
                            .set_permissions(std::fs::Permissions::from_mode(mode))?;
                    }
                    Ok(())
                }
            })
            .and_then(|_| temporary.as_file().sync_all())
            .map_err(|error| {
                AppError::new(ErrorCode::FsError, format!("write rollback: {error}"))
            })?;
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "cancelled"));
        }
        recheck_partial_worktree(&full, metadata.is_some(), &work_bytes)?;
        let persisted = if metadata.is_some() {
            temporary.persist(&full)
        } else {
            temporary.persist_noclobber(&full)
        };
        persisted.map_err(|error| {
            AppError::new(
                ErrorCode::FsError,
                format!("replace rollback target: {error}"),
            )
        })?;
        created.0.clear();
        Ok(())
    }

    pub async fn stage_hunks(
        &self,
        cwd: &Path,
        path: &str,
        hunks: &[u32],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.stage_hunks_checked(cwd, path, hunks, None, cancel)
            .await
    }

    pub async fn stage_hunks_checked(
        &self,
        cwd: &Path,
        path: &str,
        hunks: &[u32],
        expected: Option<&[DiffHunk]>,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.stage_selection(
            cwd,
            path,
            PartialSelection::Hunks(hunks, expected),
            None,
            cancel,
        )
        .await
    }

    pub async fn stage_lines(
        &self,
        cwd: &Path,
        path: &str,
        lines: &[u32],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.stage_selection(cwd, path, PartialSelection::Lines(lines), None, cancel)
            .await
    }

    pub async fn stage_lines_checked(
        &self,
        cwd: &Path,
        path: &str,
        lines: &[u32],
        token: &str,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.stage_selection(
            cwd,
            path,
            PartialSelection::Lines(lines),
            Some(token),
            cancel,
        )
        .await
    }

    async fn stage_selection(
        &self,
        cwd: &Path,
        path: &str,
        selection: PartialSelection<'_>,
        expected_token: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if selection.is_empty() {
            return Ok(());
        }
        validate_partial_path(path)?;
        let index = self.partial_index_blob(cwd, path, cancel).await?;
        let file = match std::fs::symlink_metadata(cwd.join(path)) {
            Ok(file) if file.file_type().is_file() => Some(file),
            Ok(_) => return Err(partial_error("partial changes require a regular file")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => {
                return Err(AppError::new(
                    ErrorCode::FsError,
                    format!("read file metadata: {error}"),
                ))
            }
        };
        if index.is_none() {
            if file.is_none() {
                return Err(partial_error("file no longer exists"));
            }
            match self
                .run(
                    GitInvocation::new(cwd, ["check-ignore", "-q", "--", path])
                        .git_bin(self.git_bin.clone()),
                    cancel,
                )
                .await
            {
                Ok(_) => return Err(partial_error("ignored files cannot be partially staged")),
                Err(error) if error.exit_code == Some(1) => {}
                Err(error) => return Err(error),
            }
        }
        let index_text = index.as_ref().map_or("", |blob| blob.text.as_str());
        let work_text = if file.is_some() {
            decode_partial_text(std::fs::read(cwd.join(path)).map_err(|error| {
                AppError::new(ErrorCode::FsError, format!("read worktree file: {error}"))
            })?)?
        } else {
            String::new()
        };
        // Check the same bytes we are about to stage, after taking the
        // repository write permit. An unchanged line number is insufficient.
        if let Some(expected) = expected_token {
            let actual = gitx_diff::line_stage_token(
                path,
                index.as_ref().map(|blob| blob.text.as_bytes()),
                file.as_ref().map(|_| work_text.as_bytes()),
            );
            if expected != actual {
                return Err(AppError::new(
                    ErrorCode::StaleDiff,
                    "index or worktree changed since preview; refresh and review the lines",
                ));
            }
        }
        let hunks = gitx_diff::compute_hunks(
            Some(index_text),
            Some(&work_text),
            &gitx_diff::DiffComputeOptions::default(),
        );
        selection.validate(&hunks)?;
        let content = match selection {
            PartialSelection::Lines(lines) => {
                gitx_diff::apply_selected_lines_to_base(index_text, &work_text, lines)
            }
            PartialSelection::Hunks(hunks, _) => {
                gitx_diff::apply_selected_hunks_to_base(index_text, &work_text, hunks)
            }
            PartialSelection::StagingBlock(..) => unreachable!("only used for worktree restore"),
        };
        if content == index_text {
            return Err(AppError::new(
                ErrorCode::NothingToCommit,
                "no selected changes to stage",
            ));
        }
        if file.is_none() {
            self.run(
                GitInvocation::new(cwd, ["update-index", "--force-remove", "--", path])
                    .kind(OpKind::Write)
                    .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
            return Ok(());
        }
        let mode = index
            .as_ref()
            .map(|blob| blob.mode.as_str())
            .unwrap_or_else(|| {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if file
                        .as_ref()
                        .is_some_and(|file| file.permissions().mode() & 0o111 != 0)
                    {
                        return "100755";
                    }
                }
                "100644"
            });
        // Never add the entire file before computing the selected content.
        self.stage_hunk_text(cwd, path, &content, mode, cancel)
            .await
    }

    pub(crate) async fn partial_index_blob(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<Option<PartialBlob>, AppError> {
        let out = self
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
                )
                .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
        let entries = out
            .stdout
            .split(|byte| *byte == 0)
            .filter(|entry| !entry.is_empty())
            .collect::<Vec<_>>();
        if entries.is_empty() {
            return Ok(None);
        }
        if entries.len() != 1 {
            return Err(partial_error(
                "resolve conflicts and select one regular file before partial changes",
            ));
        }
        let metadata = entries[0]
            .split(|byte| *byte == b'\t')
            .next()
            .unwrap_or_default();
        let metadata = String::from_utf8_lossy(metadata);
        let fields = metadata.split_whitespace().collect::<Vec<_>>();
        if fields.len() != 3 || fields[2] != "0" {
            return Err(partial_error("resolve conflicts before partial changes"));
        }
        self.partial_blob(cwd, fields[0], fields[1], cancel)
            .await
            .map(Some)
    }

    pub(crate) async fn partial_head_blob(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<Option<PartialBlob>, AppError> {
        let head = match self
            .run(
                GitInvocation::new(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
                    .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await
        {
            Ok(out) => String::from_utf8_lossy(&out.stdout).trim().to_string(),
            Err(error) if error.exit_code == Some(1) => {
                // Only a missing symbolic branch is unborn. A corrupt ref or
                // unreadable object must never be treated as an empty base.
                let symbolic = self
                    .run(
                        GitInvocation::new(cwd, ["symbolic-ref", "--quiet", "HEAD"])
                            .git_bin(self.git_bin.clone()),
                        cancel,
                    )
                    .await?;
                let symbolic = String::from_utf8_lossy(&symbolic.stdout);
                return match self
                    .run(
                        GitInvocation::new(
                            cwd,
                            ["show-ref", "--verify", "--quiet", symbolic.trim()],
                        )
                        .git_bin(self.git_bin.clone()),
                        cancel,
                    )
                    .await
                {
                    Err(missing) if missing.exit_code == Some(1) => Ok(None),
                    Err(other) => Err(other),
                    Ok(_) => Err(error),
                };
            }
            Err(error) => return Err(error),
        };
        self.partial_revision_blob(cwd, path, &head, cancel).await
    }

    pub(crate) async fn partial_revision_blob(
        &self,
        cwd: &Path,
        path: &str,
        revision: &str,
        cancel: &CancellationToken,
    ) -> Result<Option<PartialBlob>, AppError> {
        let out = self
            .run(
                GitInvocation::new(
                    cwd,
                    ["--literal-pathspecs", "ls-tree", "-z", revision, "--", path],
                )
                .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
        let entries = out
            .stdout
            .split(|byte| *byte == 0)
            .filter(|entry| !entry.is_empty())
            .collect::<Vec<_>>();
        if entries.is_empty() {
            return Ok(None);
        }
        if entries.len() != 1 {
            return Err(partial_error("select one regular file"));
        }
        let metadata = entries[0]
            .split(|byte| *byte == b'\t')
            .next()
            .unwrap_or_default();
        let metadata = String::from_utf8_lossy(metadata);
        let fields = metadata.split_whitespace().collect::<Vec<_>>();
        if fields.len() != 3 || fields[1] != "blob" {
            return Err(partial_error(
                "directories and submodules require whole-file operations",
            ));
        }
        self.partial_blob(cwd, fields[0], fields[2], cancel)
            .await
            .map(Some)
    }

    async fn partial_blob(
        &self,
        cwd: &Path,
        mode: &str,
        oid: &str,
        cancel: &CancellationToken,
    ) -> Result<PartialBlob, AppError> {
        if !matches!(mode, "100644" | "100755") {
            return Err(partial_error(
                "symlinks and submodules require whole-file operations",
            ));
        }
        let out = self
            .run(
                GitInvocation::new(cwd, ["cat-file", "blob", oid]).git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
        Ok(PartialBlob {
            mode: mode.to_string(),
            text: decode_partial_text(out.stdout)?,
        })
    }

    /// Unstage changed new-side lines without filtering existing blob content.
    pub async fn unstage_lines(
        &self,
        cwd: &Path,
        path: &str,
        lines: &[u32],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.unstage_selection(cwd, path, PartialSelection::Lines(lines), cancel)
            .await
    }

    pub async fn unstage_hunks(
        &self,
        cwd: &Path,
        path: &str,
        hunks: &[u32],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.unstage_hunks_checked(cwd, path, hunks, None, cancel)
            .await
    }

    pub async fn unstage_hunks_checked(
        &self,
        cwd: &Path,
        path: &str,
        hunks: &[u32],
        expected: Option<&[DiffHunk]>,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.unstage_selection(cwd, path, PartialSelection::Hunks(hunks, expected), cancel)
            .await
    }

    async fn unstage_selection(
        &self,
        cwd: &Path,
        path: &str,
        selection: PartialSelection<'_>,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if selection.is_empty() {
            return Ok(());
        }
        validate_partial_path(path)?;
        let index = self.partial_index_blob(cwd, path, cancel).await?;
        let head = self.partial_head_blob(cwd, path, cancel).await?;
        let index_text = index.as_ref().map_or("", |blob| blob.text.as_str());
        let head_text = head.as_ref().map_or("", |blob| blob.text.as_str());
        let hunks = gitx_diff::compute_hunks(
            Some(head_text),
            Some(index_text),
            &gitx_diff::DiffComputeOptions::default(),
        );
        selection.validate(&hunks)?;
        let content = match selection {
            PartialSelection::Lines(lines) => {
                gitx_diff::revert_selected_lines_to_base(head_text, index_text, lines)
            }
            PartialSelection::Hunks(hunks, _) => {
                gitx_diff::apply_unstage_hunks_to_index(head_text, index_text, hunks)
            }
            PartialSelection::StagingBlock(..) => unreachable!("only used for worktree restore"),
        };
        if content == index_text {
            return Err(AppError::new(
                ErrorCode::NothingToCommit,
                "no selected changes to unstage",
            ));
        }
        if content.is_empty() && head.is_none() {
            // Remove only the index entry, including before the first commit.
            self.run(
                GitInvocation::new(cwd, ["update-index", "--force-remove", "--", path])
                    .kind(OpKind::Write)
                    .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
            return Ok(());
        }
        let mode = &index
            .as_ref()
            .or(head.as_ref())
            .ok_or_else(|| partial_error("file no longer exists"))?
            .mode;
        // HEAD and index are already clean Git blobs. Running --path filters
        // again can alter every unselected line or execute a failing filter.
        let out = self
            .run(
                GitInvocation::new(cwd, ["hash-object", "-w", "--stdin", "--no-filters"])
                    .kind(OpKind::Write)
                    .git_bin(self.git_bin.clone())
                    .stdin(content.into_bytes()),
                cancel,
            )
            .await?;
        let oid = String::from_utf8_lossy(&out.stdout);
        self.run(
            GitInvocation::new(
                cwd,
                [
                    "update-index",
                    "--add",
                    "--cacheinfo",
                    &format!("{mode},{},{path}", oid.trim()),
                ],
            )
            .kind(OpKind::Write)
            .git_bin(self.git_bin.clone()),
            cancel,
        )
        .await?;
        Ok(())
    }
}
