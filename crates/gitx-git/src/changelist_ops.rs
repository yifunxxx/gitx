use crate::{
    changelist_blobs::ChangelistHeadReader,
    partial_commit::CommitSelection,
    partial_ops::{decode_partial_text, partial_is_link, validate_partial_path},
    GitRunner,
};
use gitx_core::{
    AppError, AssignedHunk, ChangelistCommitFile, ChangelistFileState, ChangelistsState,
    CommitOptions, CommitResult, DiffHunk, DiffSide, ErrorCode, PathAssignment,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};
use tokio_util::sync::CancellationToken;

#[derive(PartialEq)]
struct ChangelistContents {
    head: Option<String>,
    work: Option<String>,
}

impl ChangelistContents {
    fn decode(head: Option<Vec<u8>>, work: Option<Vec<u8>>) -> Result<Self, AppError> {
        if gitx_diff::too_large(head.as_deref()) || gitx_diff::too_large(work.as_deref()) {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "large files require a whole-file changelist assignment",
            ));
        }
        Ok(Self {
            head: head.map(decode_partial_text).transpose()?,
            work: work.map(decode_partial_text).transpose()?,
        })
    }
}

pub(crate) struct ChangelistPreview<'a> {
    pub diff: gitx_diff::PartialDiff<'a>,
    pub hunks: Vec<AssignedHunk>,
    pub content_token: String,
    pub problem: Option<String>,
}

fn validate_changelist_file(cwd: &Path, path: &str) -> Result<(), AppError> {
    validate_partial_path(path)?;
    let mut current = cwd.to_path_buf();
    for component in Path::new(path).components() {
        current.push(component);
        match std::fs::symlink_metadata(&current) {
            Ok(meta)
                if partial_is_link(&meta) || (current == cwd.join(path) && !meta.is_file()) =>
            {
                return Err(AppError::new(
                    ErrorCode::InvalidArgument,
                    "partial changelists require a regular file",
                ));
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(AppError::new(ErrorCode::FsError, error.to_string())),
        }
    }
    Ok(())
}

fn append_preview(
    state: &mut ChangelistsState,
    path: String,
    contents: Result<ChangelistContents, AppError>,
) -> Result<(), AppError> {
    let preview = contents.and_then(|contents| {
        let preview = GitRunner::changelist_preview_from_contents(
            &path,
            state,
            contents.head.as_deref(),
            contents.work.as_deref(),
        )?;
        Ok(ChangelistFileState {
            path: path.clone(),
            content_token: preview.content_token,
            hunks: preview.hunks,
            preview_hunks: preview.diff.into_hunks(),
            problem: preview.problem,
        })
    });
    match preview {
        Ok(preview) => {
            if let Some(problem) = &preview.problem {
                state.warnings.push(format!("{path}: {problem}"));
            }
            state.partial_files.push(preview);
        }
        Err(error) => {
            if error.code == ErrorCode::Cancelled {
                return Err(error);
            }
            state.warnings.push(format!("{path}: {}", error.message));
            state.partial_files.push(ChangelistFileState {
                path,
                content_token: String::new(),
                hunks: Vec::new(),
                preview_hunks: Vec::new(),
                problem: Some(error.message),
            });
        }
    }
    Ok(())
}

impl GitRunner {
    pub async fn changelist_resolve(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<ChangelistsState, AppError> {
        let dir = self.git_dir(cwd, cancel).await?;
        let mut state = gitx_meta::load_changelists(&dir)?;
        state.partial_files.clear();
        state.warnings.clear();
        let paths = state
            .assignments
            .iter()
            .filter(|assignment| !assignment.hunk_ranges.is_empty())
            .map(|assignment| assignment.path.clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        // A batch needs three Git commands; avoid adding overhead for small lists.
        if paths.len() <= 3 {
            for path in paths {
                let contents = self.changelist_contents(cwd, &path, cancel).await;
                append_preview(&mut state, path, contents)?;
            }
        } else {
            let mut reader = ChangelistHeadReader::new(self, cwd, paths, cancel).await?;
            loop {
                let batch = reader.next(self, cwd, cancel).await?;
                if batch.is_empty() {
                    break;
                }
                for (path, head) in batch {
                    let contents = self
                        .changelist_contents_with_head(cwd, &path, head, cancel)
                        .await;
                    append_preview(&mut state, path, contents)?;
                }
            }
        }
        Ok(state)
    }

    async fn changelist_contents(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<ChangelistContents, AppError> {
        validate_changelist_file(cwd, path)?;
        let head = self
            .read_blob_side(cwd, path, DiffSide::Head, cancel)
            .await?;
        let work = self
            .read_blob_side(cwd, path, DiffSide::Worktree, cancel)
            .await?;
        ChangelistContents::decode(head, work)
    }

    async fn changelist_contents_with_head(
        &self,
        cwd: &Path,
        path: &str,
        head: Result<Option<Vec<u8>>, AppError>,
        cancel: &CancellationToken,
    ) -> Result<ChangelistContents, AppError> {
        validate_changelist_file(cwd, path)?;
        let work = self
            .read_blob_side(cwd, path, DiffSide::Worktree, cancel)
            .await?;
        ChangelistContents::decode(head?, work)
    }

    pub(crate) fn changelist_preview_from_contents<'a>(
        path: &str,
        state: &ChangelistsState,
        head: Option<&'a str>,
        work: Option<&'a str>,
    ) -> Result<ChangelistPreview<'a>, AppError> {
        let diff = gitx_diff::PartialDiff::new(head.unwrap_or_default(), work.unwrap_or_default());
        let hunks = diff.hunks();
        let anchors = gitx_diff::hunk_anchors(hunks);
        let records = state
            .assignments
            .iter()
            .filter(|assignment| assignment.path == path)
            .collect::<Vec<_>>();
        let mut old = records
            .iter()
            .flat_map(|assignment| {
                assignment
                    .hunk_ranges
                    .iter()
                    .map(|anchor| (anchor, &assignment.list_id))
            })
            .collect::<Vec<_>>();
        old.sort_by_key(|(anchor, _)| (anchor.old_start, anchor.new_start));
        let old_anchors = old
            .iter()
            .map(|(anchor, _)| (*anchor).clone())
            .collect::<Vec<_>>();
        let mapped = gitx_diff::map_hunk_anchors(&old_anchors, &anchors);
        let active = gitx_meta::active_list_id(state);
        let default = if old.is_empty() {
            records
                .iter()
                .find(|assignment| assignment.hunk_ranges.is_empty())
                .map(|assignment| assignment.list_id.clone())
                .unwrap_or_else(|| active.clone())
        } else {
            active.clone()
        };
        let mut assigned = hunks
            .iter()
            .zip(anchors)
            .map(|(hunk, anchor)| AssignedHunk {
                index: hunk.index,
                list_id: default.clone(),
                anchor,
            })
            .collect::<Vec<_>>();
        let mut matched = BTreeSet::new();
        for ((_, list), target) in old.iter().zip(&mapped) {
            if let Some(index) = target {
                assigned[*index].list_id.clone_from(list);
                matched.insert(*index);
            }
        }
        let problem = (mapped.iter().any(Option::is_none) && matched.len() < assigned.len()).then(|| "Some blocks changed or became ambiguous. Review and reassign a block before committing this file.".to_string());
        // Identical file bytes can still align differently under the diff deadline.
        // Bind a commit to the exact ranges, changes and owners shown in the UI.
        // Repeated lines may shift an insertion inside an unchanged hunk header.
        let alignment = assigned
            .iter()
            .map(|hunk| {
                let a = &hunk.anchor;
                (
                    &hunk.list_id,
                    a.old_start,
                    a.old_lines,
                    a.new_start,
                    a.new_lines,
                    a.before.len(),
                    a.after.len(),
                    &a.change_hash,
                )
            })
            .collect::<Vec<_>>();
        let metadata = serde_json::to_vec(&(&state.lists, records, alignment))
            .map_err(|error| AppError::new(ErrorCode::Internal, error.to_string()))?;
        let content_token = gitx_diff::content_token(&[
            path.as_bytes(),
            &metadata,
            if head.is_some() {
                b"present"
            } else {
                b"absent"
            },
            head.unwrap_or_default().as_bytes(),
            if work.is_some() {
                b"present"
            } else {
                b"absent"
            },
            work.unwrap_or_default().as_bytes(),
        ]);
        Ok(ChangelistPreview {
            diff,
            hunks: assigned,
            content_token,
            problem,
        })
    }

    /// The move acknowledges the current preview, including any lost anchors.
    /// Unresolved and newly added blocks join the active list; uniquely matched
    /// blocks keep their list. Save all current anchors to make that explicit.
    pub async fn changelist_move_hunks(
        &self,
        cwd: &Path,
        path: &str,
        indexes: &[u32],
        expected: &[DiffHunk],
        target: &str,
        cancel: &CancellationToken,
    ) -> Result<ChangelistsState, AppError> {
        let dir = self.git_dir(cwd, cancel).await?;
        let state = gitx_meta::load_changelists(&dir)?;
        if !state.lists.iter().any(|list| list.id == target) {
            return Err(AppError::new(
                ErrorCode::NotFound,
                "target changelist no longer exists",
            ));
        }
        let contents = self.changelist_contents(cwd, path, cancel).await?;
        let preview = Self::changelist_preview_from_contents(
            path,
            &state,
            contents.head.as_deref(),
            contents.work.as_deref(),
        )?;
        let indexes = indexes.iter().copied().collect::<BTreeSet<_>>();
        if indexes.is_empty()
            || expected != preview.diff.hunks()
            || indexes.iter().any(|&index| {
                preview.hunks.get(index as usize).map(|hunk| hunk.index) != Some(index)
            })
        {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "diff changed since preview; refresh and review the selected blocks",
            ));
        }
        drop(preview.diff);
        // Do not create assignments that this runner cannot commit safely.
        self.validate_partial_commit_backend(cwd)?;
        self.validate_partial_commit_attributes(cwd, path, cancel)
            .await?;
        self.partial_head_blob(cwd, path, cancel).await?;
        self.partial_index_blob(cwd, path, cancel).await?;
        let mut groups: BTreeMap<String, Vec<_>> = BTreeMap::new();
        for hunk in preview.hunks {
            let owner = if indexes.contains(&hunk.index) {
                target.into()
            } else {
                hunk.list_id
            };
            groups.entry(owner).or_default().push(hunk.anchor);
        }
        // The metadata transaction checks list ownership. Re-read the exact input
        // bytes here, including absent vs empty, without running a second diff.
        if self.changelist_contents(cwd, path, cancel).await? != contents {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "file changed while assigning blocks; refresh and retry",
            ));
        }
        let result = gitx_meta::replace_hunk_assignments(
            &dir,
            path,
            &state,
            groups
                .into_iter()
                .map(|(list_id, hunk_ranges)| PathAssignment {
                    path: path.into(),
                    list_id,
                    hunk_ranges,
                })
                .collect(),
        )?;
        // The write succeeded. Return metadata now; the caller refreshes derived
        // state separately, so a refresh failure cannot invite a second write.
        Ok(result)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn commit_changelist_files(
        &self,
        cwd: &Path,
        message: &str,
        amend: bool,
        no_verify: bool,
        files: &[ChangelistCommitFile],
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        self.commit_changelist_with_options(
            cwd,
            message,
            amend,
            no_verify,
            files,
            &CommitOptions::default(),
            cancel,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn commit_changelist_with_options(
        &self,
        cwd: &Path,
        message: &str,
        amend: bool,
        no_verify: bool,
        files: &[ChangelistCommitFile],
        options: &CommitOptions,
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        if (!options.checks_only && message.trim().is_empty()) || files.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "select changes and enter a commit message",
            ));
        }
        let dir = self.git_dir(cwd, cancel).await?;
        let state = gitx_meta::load_changelists(&dir)?;
        let mut selected = Vec::new();
        for file in files {
            if file
                .list_ids
                .iter()
                .any(|id| !state.lists.iter().any(|list| list.id == *id))
            {
                return Err(AppError::new(
                    ErrorCode::InvalidArgument,
                    "a selected changelist no longer exists; review the selection",
                ));
            }
            let records = state
                .assignments
                .iter()
                .filter(|assignment| assignment.path == file.path)
                .collect::<Vec<_>>();
            if records
                .iter()
                .any(|assignment| !assignment.hunk_ranges.is_empty())
            {
                selected.push(CommitSelection::Hunks {
                    path: file.path.clone(),
                    list_ids: file.list_ids.clone(),
                    token: file.expected_token.clone().ok_or_else(|| {
                        AppError::new(
                            ErrorCode::InvalidArgument,
                            format!(
                                "{}: refresh the diff before committing assigned blocks",
                                file.path
                            ),
                        )
                    })?,
                });
            } else {
                if file.expected_token.is_some() {
                    return Err(AppError::new(
                        ErrorCode::InvalidArgument,
                        "partial assignment changed to whole-file; review before committing",
                    ));
                }
                let owner = records
                    .first()
                    .map(|assignment| assignment.list_id.clone())
                    .unwrap_or_else(|| gitx_meta::active_list_id(&state));
                if (file.list_ids.is_empty() && !records.is_empty())
                    || (!file.list_ids.is_empty() && !file.list_ids.contains(&owner))
                {
                    return Err(AppError::new(
                        ErrorCode::InvalidArgument,
                        "file changed changelists; refresh and review before committing",
                    ));
                }
                selected.push(CommitSelection::Whole {
                    path: file.path.clone(),
                });
            }
        }
        if selected
            .iter()
            .all(|selection| matches!(selection, CommitSelection::Whole { .. }))
        {
            let paths = files
                .iter()
                .map(|file| file.path.clone())
                .collect::<Vec<_>>();
            return self
                .commit_create_with_options(
                    cwd,
                    message,
                    amend,
                    no_verify,
                    Some(&paths),
                    None,
                    options,
                    cancel,
                )
                .await;
        }
        let result = self
            .commit_selections(
                cwd,
                message.trim(),
                amend,
                no_verify,
                &selected,
                Some(&state),
                options,
                cancel,
            )
            .await?;
        if options.checks_only || result.warning.is_some() {
            Ok(result)
        } else {
            Ok(self.restore_after_commit(cwd, result).await)
        }
    }
}
