//! High-level git operations for M1 (status / stage / commit / log / init / diff sides).

use crate::paths::decode_porcelain_value;
use crate::runner::{read_prefix, GitInvocation, GitRunner, OpKind};
use crate::status::parse_status_porcelain_v2;
use gitx_core::{
    AppError, BlameLine, BlameResult, BlobContent, BranchInfo, ChangedFile, CommitDetails,
    CommitOptions, CommitResult, DiffSide, ErrorCode, HistoryCommit, HistoryPage, LogFilters,
    LogLocation, LogOrder, StatusSnapshot, TreeEntry,
};
use std::path::Path;
use tokio_util::sync::CancellationToken;

const BLOB_PREVIEW_LIMIT: usize = gitx_diff::TOO_LARGE_BYTES;

#[derive(Default)]
struct BlobReadOptions {
    directories_absent: bool,
    limit: Option<usize>,
}

pub(crate) struct CommitIndexLock {
    pub(crate) path: std::path::PathBuf,
    pub(crate) file: Option<std::fs::File>,
}

impl CommitIndexLock {
    pub(crate) fn acquire(git_dir: &Path) -> Result<Self, AppError> {
        let path = git_dir.join("index.lock");
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|error| {
                if error.kind() == std::io::ErrorKind::AlreadyExists {
                    AppError::new(
                        ErrorCode::IndexLocked,
                        "Git index.lock already exists. Wait for other Git operations to finish, then retry.",
                    )
                } else {
                    AppError::new(ErrorCode::FsError, format!("cannot lock Git index: {error}"))
                }
            })?;
        Ok(Self {
            path,
            file: Some(file),
        })
    }
}

impl Drop for CommitIndexLock {
    fn drop(&mut self) {
        self.file.take();
        let _ = std::fs::remove_file(&self.path);
    }
}

fn read_worktree_blob(
    cwd: &Path,
    path: &str,
    directories_absent: bool,
) -> Result<Option<Vec<u8>>, AppError> {
    let full = cwd.join(path);
    match std::fs::read(&full) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) if directories_absent && directory_read_error(&full, &error) => Ok(None),
        Err(error) => Err(AppError::new(
            ErrorCode::FsError,
            format!("read worktree file: {error}"),
        )),
    }
}

fn directory_read_error(path: &Path, error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::NotADirectory
        || std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir())
}

fn lookup_is_directory(output: &[u8], rev: &str, path: &str) -> bool {
    let path = path.as_bytes();
    let mut records = output
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .peekable();
    if records.peek().is_none() {
        return false;
    }
    records.all(|entry| {
        let Some(tab) = entry.iter().position(|byte| *byte == b'\t') else {
            return false;
        };
        let name = &entry[tab + 1..];
        if rev.is_empty() {
            // The index has no ordinary directory entries. Only descendants,
            // with no exact entry at any stage, prove there is no file here.
            name.strip_prefix(path)
                .is_some_and(|suffix| suffix.starts_with(b"/"))
        } else {
            name == path && entry[..tab].starts_with(b"040000 tree ")
        }
    })
}

impl GitRunner {
    pub async fn status_get(
        &self,
        cwd: &Path,
        repo_id: &str,
        version: u64,
        cancel: &CancellationToken,
    ) -> Result<StatusSnapshot, AppError> {
        let out = self.status_probe(cwd, cancel).await?;
        Ok(parse_status_porcelain_v2(&out.stdout, repo_id, version))
    }

    /// Write UTF-8 text into a worktree file. Does not stage the change.
    pub async fn file_write_worktree(
        &self,
        cwd: &Path,
        file_path: &str,
        content: &str,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        let full = crate::paths::resolve_worktree_file(cwd, file_path)?;
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                AppError::new(
                    ErrorCode::FsError,
                    format!("mkdir {}: {e}", parent.display()),
                )
            })?;
        }
        std::fs::write(&full, content.as_bytes())
            .map_err(|e| AppError::new(ErrorCode::FsError, format!("write {file_path}: {e}")))?;
        Ok(())
    }

    pub async fn init_repo(
        &self,
        dir: &Path,
        initial_branch: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if dir.join(".git").exists() {
            return Err(AppError::new(
                ErrorCode::AlreadyRepository,
                "directory is already a git repository",
            ));
        }
        std::fs::create_dir_all(dir).map_err(|e| {
            AppError::new(
                ErrorCode::FsError,
                format!("failed to create directory: {e}"),
            )
        })?;

        let mut inv_args: Vec<String> = vec!["init".into()];
        if let Some(b) = initial_branch {
            inv_args.push("-b".into());
            inv_args.push(b.to_string());
        }
        let inv = GitInvocation::new(dir, inv_args)
            .kind(OpKind::Write)
            .git_bin(self.git_bin.clone());
        self.run(inv, cancel).await?;
        Ok(())
    }

    pub async fn stage_paths(
        &self,
        cwd: &Path,
        paths: &[String],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if paths.is_empty() {
            return Ok(());
        }
        let stdin = pathspec_nul(paths);
        let inv = GitInvocation::new(
            cwd,
            ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
        )
        .kind(OpKind::Write)
        .git_bin(self.git_bin.clone())
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(stdin);
        self.run(inv, cancel).await?;
        Ok(())
    }

    pub async fn unstage_paths(
        &self,
        cwd: &Path,
        paths: &[String],
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if paths.is_empty() {
            return Ok(());
        }
        // Prefer restore --staged; fall back to rm --cached for unborn HEAD.
        let stdin = pathspec_nul(paths);
        let inv = GitInvocation::new(
            cwd,
            [
                "restore",
                "--staged",
                "--pathspec-from-file=-",
                "--pathspec-file-nul",
            ],
        )
        .kind(OpKind::Write)
        .git_bin(self.git_bin.clone())
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(stdin.clone());
        match self.run(inv, cancel).await {
            Ok(_) => Ok(()),
            Err(_) => {
                let inv = GitInvocation::new(
                    cwd,
                    [
                        "rm",
                        "--cached",
                        "-q",
                        "--ignore-unmatch",
                        "--pathspec-from-file=-",
                        "--pathspec-file-nul",
                    ],
                )
                .kind(OpKind::Write)
                .git_bin(self.git_bin.clone())
                .env("GIT_LITERAL_PATHSPECS", "1")
                .stdin(stdin);
                self.run(inv, cancel).await?;
                Ok(())
            }
        }
    }

    pub async fn add_paths(
        &self,
        cwd: &Path,
        paths: &[String],
        force: bool,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        if paths.is_empty() {
            return Ok(());
        }
        let stdin = pathspec_nul(paths);
        let mut args = vec!["add".to_string()];
        if force {
            args.push("-f".into());
        }
        args.push("--pathspec-from-file=-".into());
        args.push("--pathspec-file-nul".into());
        let inv = GitInvocation::new(cwd, args)
            .kind(OpKind::Write)
            .git_bin(self.git_bin.clone())
            .env("GIT_LITERAL_PATHSPECS", "1")
            .stdin(stdin);
        self.run(inv, cancel).await?;
        Ok(())
    }

    pub async fn read_blob_side(
        &self,
        cwd: &Path,
        path: &str,
        side: DiffSide,
        cancel: &CancellationToken,
    ) -> Result<Option<Vec<u8>>, AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        match side {
            DiffSide::Worktree => read_worktree_blob(cwd, path, false),
            DiffSide::Index => self.read_git_blob(cwd, "", path, false, cancel).await,
            DiffSide::Head => self.read_git_blob(cwd, "HEAD", path, false, cancel).await,
        }
    }

    // Keep the successful read to one process. Only failed reads need a tree/index
    // lookup to prove that a file is absent; exit 128 alone is not that proof.
    pub(crate) async fn read_git_blob(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        directories_absent: bool,
        cancel: &CancellationToken,
    ) -> Result<Option<Vec<u8>>, AppError> {
        Ok(self
            .read_git_blob_with_options(
                cwd,
                rev,
                path,
                BlobReadOptions {
                    directories_absent,
                    limit: None,
                },
                cancel,
            )
            .await?
            .map(|(bytes, _)| bytes))
    }

    async fn read_git_blob_with_options(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        options: BlobReadOptions,
        cancel: &CancellationToken,
    ) -> Result<Option<(Vec<u8>, u64)>, AppError> {
        let spec = if rev.is_empty() {
            format!(":0:{path}")
        } else {
            format!("{rev}:{path}")
        };
        let mut invocation = GitInvocation::new(cwd, ["cat-file", "blob", "--", &spec]);
        if let Some(limit) = options.limit {
            invocation = invocation.stdout_limit(limit);
        }
        let error = match self.run(invocation, cancel).await {
            Ok(out) => return Ok(Some((out.stdout, out.stdout_bytes))),
            Err(error) if error.exit_code == Some(128) => error,
            Err(error) => return Err(error),
        };
        let args = if rev.is_empty() {
            vec![
                "--literal-pathspecs",
                "ls-files",
                "--stage",
                "-z",
                "--",
                path,
            ]
        } else {
            vec!["--literal-pathspecs", "ls-tree", "-z", "--", rev, path]
        };
        match self.run(GitInvocation::new(cwd, args), cancel).await {
            Ok(out) if out.stdout.is_empty() => Ok(None),
            Ok(out)
                if options.directories_absent && lookup_is_directory(&out.stdout, rev, path) =>
            {
                if !rev.is_empty() {
                    // ls-tree can list an entry whose object is missing. Confirm
                    // the tree exists before treating this endpoint as no file.
                    let kind = self
                        .run(
                            GitInvocation::new(cwd, ["cat-file", "-t", "--", &spec]),
                            cancel,
                        )
                        .await?;
                    if kind.stdout != b"tree\n" {
                        return Err(error);
                    }
                }
                Ok(None)
            }
            // Existing entries include unmerged index stages and non-blob
            // objects. Neither is a deleted file; retain the original error.
            Ok(_) => Err(error),
            Err(lookup) if rev == "HEAD" && lookup.exit_code == Some(128) => {
                if self.head_is_unborn(cwd, cancel).await? {
                    Ok(None)
                } else {
                    Err(lookup)
                }
            }
            Err(lookup) => Err(lookup),
        }
    }

    pub(crate) async fn head_is_unborn(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<bool, AppError> {
        let symbolic = match self
            .run(
                GitInvocation::new(cwd, ["symbolic-ref", "--quiet", "HEAD"]),
                cancel,
            )
            .await
        {
            Ok(out) => out,
            Err(error) if error.exit_code == Some(1) => return Ok(false),
            Err(error) => return Err(error),
        };
        let name = String::from_utf8_lossy(&symbolic.stdout);
        match self
            .run(
                GitInvocation::new(cwd, ["show-ref", "--verify", "--quiet", "--", name.trim()]),
                cancel,
            )
            .await
        {
            Ok(_) => Ok(false),
            Err(error) if error.exit_code == Some(1) => Ok(true),
            Err(error) => Err(error),
        }
    }

    pub async fn stage_hunk_text(
        &self,
        cwd: &Path,
        path: &str,
        new_index_text: &str,
        mode: &str,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        // hash-object -w --stdin --path=<path> then update-index --cacheinfo
        let inv = GitInvocation::new(
            cwd,
            ["hash-object", "-w", "--stdin", &format!("--path={path}")],
        )
        .kind(OpKind::Write)
        .git_bin(self.git_bin.clone())
        .stdin(new_index_text.as_bytes().to_vec());
        let out = self.run(inv, cancel).await?;
        let sha = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let cacheinfo = format!("{mode},{sha},{path}");
        let inv = GitInvocation::new(cwd, ["update-index", "--add", "--cacheinfo", &cacheinfo])
            .kind(OpKind::Write)
            .git_bin(self.git_bin.clone());
        self.run(inv, cancel).await?;
        Ok(())
    }

    pub async fn file_mode_in_index(
        &self,
        cwd: &Path,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        let inv = GitInvocation::new(cwd, ["ls-files", "-s", "--", path])
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        match self.run(inv, cancel).await {
            Ok(out) => {
                let line = String::from_utf8_lossy(&out.stdout);
                let mode = line.split_whitespace().next().unwrap_or("100644");
                Ok(mode.to_string())
            }
            Err(_) => Ok("100644".into()),
        }
    }

    pub async fn commit_create(
        &self,
        cwd: &Path,
        message: &str,
        amend: bool,
        no_verify: bool,
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        self.commit_create_ex(cwd, message, amend, no_verify, None, None, cancel)
            .await
    }

    /// Commit selected files or lines through the same private-index transaction.
    #[allow(clippy::too_many_arguments)]
    pub async fn commit_create_ex(
        &self,
        cwd: &Path,
        message: &str,
        amend: bool,
        no_verify: bool,
        paths: Option<&[String]>,
        partial: Option<&[gitx_core::PartialFileSelection]>,
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        self.commit_create_with_options(
            cwd,
            message,
            amend,
            no_verify,
            paths,
            partial,
            &CommitOptions::default(),
            cancel,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn commit_create_with_options(
        &self,
        cwd: &Path,
        message: &str,
        amend: bool,
        no_verify: bool,
        paths: Option<&[String]>,
        partial: Option<&[gitx_core::PartialFileSelection]>,
        options: &CommitOptions,
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        let trimmed = message.trim();
        if trimmed.is_empty() && !options.checks_only {
            return Err(AppError::new(
                ErrorCode::EmptyCommitMessage,
                "commit message is empty",
            ));
        }

        let mut commit_all_paths = Vec::new();
        if options.commit_all_when_nothing_staged && paths.is_none() && partial.is_none() {
            let status = self.status_get(cwd, "", 0, cancel).await?;
            use gitx_core::FileChangeKind::{Ignored, Unmerged, Untracked};
            let tracked = |file: &&gitx_core::FileChange| !matches!(file.kind, Untracked | Ignored);
            if !status
                .files
                .iter()
                .filter(tracked)
                .any(|file| file.index_status != "." || file.kind == Unmerged)
            {
                for file in status
                    .files
                    .iter()
                    .filter(tracked)
                    .filter(|file| file.worktree_status != ".")
                {
                    if let Some(from) = &file.orig_path {
                        commit_all_paths.push(from.clone());
                    }
                    commit_all_paths.push(file.path.clone());
                }
                commit_all_paths.sort();
                commit_all_paths.dedup();
            }
        }
        let paths =
            paths.or_else(|| (!commit_all_paths.is_empty()).then_some(commit_all_paths.as_slice()));

        if let Some(partial) = partial {
            // Do not fall back to committing the entire index for an empty
            // partial request, or silently ignore a simultaneous path selection.
            if partial.is_empty() || paths.is_some_and(|paths| !paths.is_empty()) {
                return Err(AppError::new(
                    ErrorCode::InvalidArgument,
                    "provide nonempty partial selections without a whole-file selection",
                ));
            }
            let result = self
                .commit_partial(cwd, trimmed, amend, no_verify, partial, options, cancel)
                .await?;
            return if options.checks_only || result.warning.is_some() {
                Ok(result)
            } else {
                Ok(self.restore_after_commit(cwd, result).await)
            };
        }

        if paths.is_some_and(|paths| !paths.is_empty()) || options.amend_target.is_some() {
            let paths = paths.unwrap_or_default();
            let selections = paths
                .iter()
                .cloned()
                .map(|path| crate::partial_commit::CommitSelection::Whole { path })
                .collect::<Vec<_>>();
            let result = self
                .commit_selections(
                    cwd,
                    trimmed,
                    amend,
                    no_verify,
                    &selections,
                    None,
                    options,
                    cancel,
                )
                .await?;
            return if options.checks_only || result.warning.is_some() {
                Ok(result)
            } else {
                Ok(self.restore_after_commit(cwd, result).await)
            };
        }

        if options.check_whitespace || options.checks_only {
            self.check_commit_whitespace(GitInvocation::new(cwd, COMMIT_WHITESPACE_ARGS), cancel)
                .await?;
        }
        if options.checks_only {
            return Ok(checked_commit());
        }
        let extra = commit_metadata_args(options)?;
        let mut args = vec![
            "commit".to_string(),
            "-q".to_string(),
            "-F".to_string(),
            "-".to_string(),
            "--cleanup=strip".to_string(),
        ];
        if amend {
            args.push("--amend".into());
        }
        if no_verify {
            args.push("--no-verify".into());
        }
        args.extend(extra);
        let inv = GitInvocation::new(cwd, args)
            .kind(OpKind::Write)
            .stdin(format!("{trimmed}\n"))
            .timeout(Some(std::time::Duration::from_secs(120)));
        self.run(inv, cancel).await.map_err(classify_commit_error)?;
        let (result, _) = self.commit_result_from_head(cwd, amend, cancel).await?;
        Ok(self.restore_after_commit(cwd, result).await)
    }

    pub(crate) async fn check_commit_whitespace(
        &self,
        invocation: GitInvocation,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        self.run(
            invocation.error_from_stdout().stdout_limit(16 * 1024),
            cancel,
        )
        .await
        .map(|_| ())
        .map_err(|mut error| {
            error.message = format!("Commit whitespace check failed: {}", error.message);
            let args = error.args.get_or_insert_with(|| serde_json::json!({}));
            if let Some(args) = args.as_object_mut() {
                args.insert("commitCheck".into(), serde_json::json!("whitespace"));
            }
            error
        })
    }

    pub(crate) async fn commit_result_from_head(
        &self,
        cwd: &Path,
        amend: bool,
        cancel: &CancellationToken,
    ) -> Result<(CommitResult, String), AppError> {
        let out = self
            .run(
                GitInvocation::new(
                    cwd,
                    ["log", "-1", "--no-show-signature", "--format=%H%n%T%n%s"],
                )
                .kind(OpKind::Read)
                .git_bin(self.git_bin.clone()),
                cancel,
            )
            .await?;
        let text = String::from_utf8_lossy(&out.stdout);
        let mut lines = text.lines();
        let sha = lines.next().unwrap_or_default().trim().to_string();
        let tree = lines.next().unwrap_or_default().trim().to_string();
        let subject = lines.next().unwrap_or_default().trim().to_string();
        if sha.is_empty() || tree.is_empty() {
            return Err(AppError::new(
                ErrorCode::GitCommandFailed,
                "commit succeeded but HEAD could not be read",
            ));
        }
        Ok((
            CommitResult {
                warning: None,
                sha,
                subject,
                amended: amend,
            },
            tree,
        ))
    }

    /// Aggregate identities in Git rather than transferring one line per commit.
    pub async fn log_users(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<(Vec<String>, Option<String>), AppError> {
        let users = self.run(
            GitInvocation::new(
                cwd,
                [
                    "shortlog",
                    "--summary",
                    "--email",
                    "--exclude=refs/gitx/*",
                    "--exclude=refs/stash",
                    "--all",
                ],
            )
            .timeout(Some(std::time::Duration::from_secs(60))),
            cancel,
        );
        let identity = self.run(
            GitInvocation::new(cwd, ["config", "--get", "user.email"]),
            cancel,
        );
        let (users, identity) = tokio::join!(users, identity);
        let identities = String::from_utf8_lossy(&users?.stdout)
            .lines()
            .filter_map(|line| line.split_once('\t').map(|(_, user)| user.to_owned()))
            .collect();
        let email = match identity {
            Ok(result) => Some(String::from_utf8_lossy(&result.stdout).trim().to_owned())
                .filter(|s| !s.is_empty()),
            Err(err) if err.exit_code == Some(1) => None,
            Err(err) => return Err(err),
        };
        Ok((identities, email))
    }

    /// Locate using one hash-only walk, without loading every page's metadata or graph.
    pub async fn log_locate(
        &self,
        cwd: &Path,
        revision: &str,
        filters: &LogFilters,
        cancel: &CancellationToken,
    ) -> Result<LogLocation, AppError> {
        let revision = format!("{}^{{commit}}", revision.trim());
        let resolved = self
            .run(
                GitInvocation::new(
                    cwd,
                    ["rev-parse", "--verify", "--end-of-options", &revision],
                ),
                cancel,
            )
            .await?;
        let sha = String::from_utf8_lossy(&resolved.stdout).trim().to_string();
        let mut args = vec!["rev-list".to_string()];
        append_log_filters(&mut args, filters);
        let out = self
            .run(
                GitInvocation::new(cwd, args).timeout(Some(std::time::Duration::from_secs(60))),
                cancel,
            )
            .await?;
        let offset = out
            .stdout
            .split(|b| *b == b'\n')
            .position(|line| line == sha.as_bytes());
        Ok(LogLocation {
            sha,
            offset: offset.and_then(|n| u32::try_from(n).ok()),
        })
    }

    pub async fn log_page(
        &self,
        cwd: &Path,
        offset: u32,
        limit: u32,
        filters: &LogFilters,
        cancel: &CancellationToken,
    ) -> Result<(Vec<RawLogCommit>, bool), AppError> {
        let skip = offset.to_string();
        let max = (limit + 1).to_string();
        let mut args: Vec<String> = vec![
            "log".into(),
            format!("--skip={skip}"),
            format!("--max-count={max}"),
            "-z".into(),
            "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%s%x00%D".into(),
            "--decorate-refs-exclude=refs/gitx/*".into(),
            "--decorate-refs-exclude=refs/stash".into(),
            "--decorate=short".into(),
            "--no-show-signature".into(),
            "--no-patch".into(),
            "--no-notes".into(),
        ];
        append_log_filters(&mut args, filters);

        let inv = GitInvocation::new(cwd, args)
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone())
            .timeout(Some(std::time::Duration::from_secs(60)));

        let out = match self.run(inv, cancel).await {
            Ok(o) => o,
            Err(err)
                if err.exit_code == Some(128)
                    && (err.message.contains("does not have any commits yet")
                        || err.message.contains("bad default revision")) =>
            {
                // Only an unborn repository is an empty result. Invalid filters remain errors.
                return Ok((Vec::new(), false));
            }
            Err(err) => return Err(err),
        };

        let text = String::from_utf8_lossy(&out.stdout);
        // Git -z terminates each seven-field record with another NUL, including
        // records whose final decoration field is empty.
        let fields: Vec<_> = text.split_terminator('\0').collect();
        let mut commits = Vec::new();
        for fields in fields.chunks_exact(7) {
            let sha = fields[0].to_string();
            let parents = if fields[1].is_empty() {
                Vec::new()
            } else {
                fields[1]
                    .split_whitespace()
                    .map(|s| s.to_string())
                    .collect()
            };
            let refs = if !fields[6].is_empty() {
                fields[6]
                    .split(", ")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect()
            } else {
                Vec::new()
            };
            commits.push(RawLogCommit {
                sha,
                parents,
                author: fields[2].to_string(),
                author_email: fields[3].to_string(),
                author_time: fields[4].parse().unwrap_or(0),
                subject: fields[5].to_string(),
                refs,
            });
        }

        let truncated = commits.len() as u32 > limit;
        if truncated {
            commits.truncate(limit as usize);
        }
        Ok((commits, truncated))
    }

    pub async fn diff_refs_name_status(
        &self,
        cwd: &Path,
        left: &str,
        right: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<ChangedFile>, AppError> {
        let left_worktree = left.eq_ignore_ascii_case("WORKTREE") || left.is_empty();
        let right_worktree = right.eq_ignore_ascii_case("WORKTREE") || right.is_empty();
        if left_worktree && right_worktree {
            return Ok(Vec::new());
        }
        let empty_tree = if left == "EMPTY" || right == "EMPTY" {
            Some(self.empty_tree(cwd, cancel).await?)
        } else {
            None
        };
        let left = if left == "EMPTY" {
            empty_tree.as_deref().unwrap()
        } else {
            left
        };
        let right = if right == "EMPTY" {
            empty_tree.as_deref().unwrap()
        } else {
            right
        };
        let mut args = vec![
            "diff".to_string(),
            "--name-status".into(),
            "-z".into(),
            "-M".into(),
        ];
        if left_worktree {
            // Git accepts a working tree only as the destination; -R reverses
            // statuses and rename paths as well as the displayed direction.
            args.push("-R".into());
            args.push(right.to_string());
        } else if right_worktree {
            args.push(left.to_string());
        } else {
            args.push(left.to_string());
            args.push(right.to_string());
        }
        args.push("--".into());
        let inv = GitInvocation::new(cwd, args)
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        Ok(parse_name_status_z(&out.stdout))
    }

    pub async fn empty_tree(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        let out = self
            .run(
                GitInvocation::new(cwd, ["hash-object", "-w", "-t", "tree", "--stdin"])
                    .git_bin(self.git_bin.clone())
                    .stdin(Vec::<u8>::new()),
                cancel,
            )
            .await?;
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub async fn read_blob_at(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<Option<Vec<u8>>, AppError> {
        if rev == "EMPTY" {
            return Ok(None);
        }
        if rev.eq_ignore_ascii_case("WORKTREE") || rev.is_empty() {
            return self
                .read_blob_side(cwd, path, DiffSide::Worktree, cancel)
                .await;
        }
        if rev.eq_ignore_ascii_case("INDEX") || rev == ":0" {
            return self
                .read_blob_side(cwd, path, DiffSide::Index, cancel)
                .await;
        }
        self.read_git_blob(cwd, rev, path, false, cancel).await
    }

    /// Read one file endpoint for display-only diffs. A directory at the same
    /// path has no file content, as does a child blocked by a replacement file.
    /// Explicit previews and partial writes keep the strict blob reader above.
    pub async fn read_diff_blob_at(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<Option<Vec<u8>>, AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        if rev == "EMPTY" {
            return Ok(None);
        }
        if rev.eq_ignore_ascii_case("WORKTREE") || rev.is_empty() {
            return read_worktree_blob(cwd, path, true);
        }
        let git_rev = if rev.eq_ignore_ascii_case("INDEX") || rev == ":0" {
            ""
        } else {
            rev
        };
        self.read_git_blob(cwd, git_rev, path, true, cancel).await
    }

    pub async fn file_history(
        &self,
        cwd: &Path,
        path: &str,
        offset: u32,
        limit: u32,
        all_branches: bool,
        cancel: &CancellationToken,
    ) -> Result<HistoryPage, AppError> {
        // --skip can bypass the rename records needed by --follow and lose all
        // history under the earlier path. Follow from the tip, then discard the
        // prefix while parsing; only the requested page is materialized.
        let max = (u64::from(offset) + u64::from(limit) + 1).to_string();
        let mut args: Vec<String> = vec![
            "--literal-pathspecs".into(),
            "log".into(),
            format!("--max-count={max}"),
            "--follow".into(),
            "--name-status".into(),
            "-z".into(),
            "--root".into(),
            "--no-color".into(),
            "--no-notes".into(),
            "--no-show-signature".into(),
            "--no-decorate".into(),
            "--encoding=UTF-8".into(),
            "--format=%x00%H%x00%P%x00%an%x00%ae%x00%at%x00%s".into(),
        ];
        if all_branches {
            args.push("--all".into());
        }
        args.push("--".into());
        args.push(path.to_string());

        let inv = GitInvocation::new(cwd, args)
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone())
            .timeout(Some(std::time::Duration::from_secs(120)));
        let out = match self.run(inv, cancel).await {
            Ok(o) => o,
            Err(err)
                if !all_branches
                    && err.exit_code == Some(128)
                    && self.head_is_unborn(cwd, cancel).await? =>
            {
                return Ok(HistoryPage {
                    commits: Vec::new(),
                    truncated: false,
                    next_offset: offset,
                });
            }
            Err(err) => return Err(err),
        };

        let mut commits = parse_file_history_z(&out.stdout, path, offset)
            .map_err(|error| error.with_command(out.command))?;

        let truncated = commits.len() as u32 > limit;
        if truncated {
            commits.truncate(limit as usize);
        }
        Ok(HistoryPage {
            next_offset: offset + commits.len() as u32,
            truncated,
            commits,
        })
    }

    pub async fn blame_file(
        &self,
        cwd: &Path,
        path: &str,
        rev: &str,
        ignore_whitespace: bool,
        cancel: &CancellationToken,
    ) -> Result<BlameResult, AppError> {
        if rev.starts_with('-') {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "invalid blame revision",
            ));
        }
        let mut args = vec!["blame".to_string(), "--line-porcelain".into()];
        if ignore_whitespace {
            args.push("-w".into());
        }
        if !rev.is_empty() && !rev.eq_ignore_ascii_case("WORKTREE") {
            args.push(rev.to_string());
        }
        args.push("--".into());
        args.push(path.to_string());

        let inv = GitInvocation::new(cwd, args)
            .stdout_limit(32 * 1024 * 1024)
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone())
            .timeout(Some(std::time::Duration::from_secs(120)));
        let out = self.run(inv, cancel).await?;

        if out.stdout_bytes > out.stdout.len() as u64 {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "Blame output too large",
            ));
        }
        // Parsing a large porcelain response can outlive the Git process.
        // Keep the async runtime free to receive cancellation during that work.
        let token = cancel.clone();
        let lines = tokio::task::spawn_blocking(move || parse_blame_porcelain(&out.stdout, &token))
            .await
            .map_err(|err| AppError::new(ErrorCode::Internal, err.to_string()))??;
        Ok(BlameResult {
            path: path.to_string(),
            rev: if rev.is_empty() {
                "HEAD".into()
            } else {
                rev.to_string()
            },
            lines,
        })
    }

    /// Resolve a revision once so a multi-step reader can keep one immutable snapshot.
    pub async fn resolve_revision(
        &self,
        cwd: &Path,
        rev: &str,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        let peeled = format!("{rev}^{{}}");
        let inv = GitInvocation::new(cwd, ["rev-parse", "--verify", "--end-of-options", &peeled])
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        let oid = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !matches!(oid.len(), 40 | 64) || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(AppError::new(
                ErrorCode::Internal,
                "invalid resolved object ID",
            ));
        }
        Ok(oid)
    }

    pub async fn tree_list(
        &self,
        cwd: &Path,
        rev: &str,
        dir: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<TreeEntry>, AppError> {
        let prefix = if dir.is_empty() || dir == "/" {
            String::new()
        } else {
            let mut d = dir.trim_matches('/').to_string();
            if !d.ends_with('/') {
                d.push('/');
            }
            d
        };
        let spec = if prefix.is_empty() {
            rev.to_string()
        } else {
            let dir_no_slash = prefix.trim_end_matches('/');
            format!("{rev}:{dir_no_slash}")
        };
        let inv = GitInvocation::new(cwd, ["ls-tree", "-z", "--long", "--", &spec])
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        Ok(parse_ls_tree_z(&out.stdout, &prefix))
    }

    pub async fn blob_read(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<BlobContent, AppError> {
        let (bytes, size) = self
            .read_preview_blob(cwd, rev, path, false, cancel)
            .await?
            .ok_or_else(|| {
                AppError::new(
                    ErrorCode::NotFound,
                    format!("file not found at {rev}: {path}"),
                )
            })?;
        let binary = bytes.iter().take(8000).any(|&c| c == 0);
        let too_large = size > BLOB_PREVIEW_LIMIT as u64;
        let text = if binary || too_large {
            None
        } else {
            Some(String::from_utf8_lossy(&bytes).into_owned())
        };
        Ok(BlobContent {
            path: path.to_string(),
            rev: rev.to_string(),
            text,
            binary,
            too_large,
            size,
        })
    }

    pub(crate) async fn read_preview_blob(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        directories_absent: bool,
        cancel: &CancellationToken,
    ) -> Result<Option<(Vec<u8>, u64)>, AppError> {
        if rev == "EMPTY" {
            return Ok(None);
        }
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        if rev.eq_ignore_ascii_case("WORKTREE") || rev.is_empty() {
            let full = cwd.join(path);
            let read = async {
                let mut file = tokio::fs::File::open(&full).await?;
                read_prefix(&mut file, BLOB_PREVIEW_LIMIT).await
            };
            return tokio::select! {
                biased;
                _ = cancel.cancelled() => Err(AppError::new(ErrorCode::Cancelled, "operation cancelled")),
                result = read => match result {
                    Ok(blob) => Ok(Some(blob)),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                    Err(error) if directories_absent && directory_read_error(&full, &error) => Ok(None),
                    Err(error) => Err(AppError::new(ErrorCode::FsError, format!("read worktree file: {error}"))),
                },
            };
        }
        let git_rev = if rev.eq_ignore_ascii_case("INDEX") || rev == ":0" {
            ""
        } else {
            rev
        };
        self.read_git_blob_with_options(
            cwd,
            git_rev,
            path,
            BlobReadOptions {
                limit: Some(BLOB_PREVIEW_LIMIT),
                directories_absent,
            },
            cancel,
        )
        .await
    }

    pub async fn checkout_path_from_rev(
        &self,
        cwd: &Path,
        rev: &str,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        let inv = GitInvocation::new(cwd, ["checkout", rev, "--", path])
            .env("GIT_LITERAL_PATHSPECS", "1")
            .kind(OpKind::Write)
            .git_bin(self.git_bin.clone());
        self.run(inv, cancel).await?;
        Ok(())
    }

    pub async fn list_refs(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<Vec<String>, AppError> {
        let inv = GitInvocation::new(
            cwd,
            [
                "for-each-ref",
                "--format=%(refname:short)",
                "refs/heads",
                "refs/tags",
                "refs/remotes",
            ],
        )
        .kind(OpKind::Read)
        .git_bin(self.git_bin.clone());
        let out = match self.run(inv, cancel).await {
            Ok(o) => o,
            Err(_) => return Ok(Vec::new()),
        };
        Ok(String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect())
    }

    pub async fn git_common_dir(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<std::path::PathBuf, AppError> {
        let inv = GitInvocation::new(cwd, ["rev-parse", "--git-common-dir"])
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        crate::paths::parse_git_path_output(cwd, &out.stdout)
    }

    pub async fn log_commit_details(
        &self,
        cwd: &Path,
        sha: &str,
        cancel: &CancellationToken,
    ) -> Result<CommitDetails, AppError> {
        let inv = GitInvocation::new(
            cwd,
            [
                "show",
                "-s",
                "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%s%x00%b%x00%D",
                "--decorate-refs-exclude=refs/gitx/*",
                "--decorate-refs-exclude=refs/stash",
                "--decorate=short",
                "--no-show-signature",
                "--end-of-options",
                sha,
            ],
        )
        .kind(OpKind::Read)
        .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        let text = String::from_utf8_lossy(&out.stdout);
        let fields: Vec<&str> = text.trim_end_matches('\n').split('\0').collect();
        if fields.len() < 10 {
            return Err(AppError::new(
                ErrorCode::GitCommandFailed,
                "unexpected git show format",
            ));
        }
        let parents = if fields[1].is_empty() {
            Vec::new()
        } else {
            fields[1]
                .split_whitespace()
                .map(|s| s.to_string())
                .collect()
        };
        let refs = if fields.len() > 10 && !fields[10].is_empty() {
            fields[10]
                .split(", ")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        } else {
            Vec::new()
        };
        Ok(CommitDetails {
            sha: fields[0].to_string(),
            parents,
            author: fields[2].to_string(),
            author_email: fields[3].to_string(),
            author_time: fields[4].parse().unwrap_or(0),
            committer: fields[5].to_string(),
            committer_email: fields[6].to_string(),
            committer_time: fields[7].parse().unwrap_or(0),
            subject: fields[8].to_string(),
            body: fields[9].to_string(),
            refs,
        })
    }

    pub async fn commit_changed_files(
        &self,
        cwd: &Path,
        sha: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<ChangedFile>, AppError> {
        // Ask Git for the first-parent diff directly, including additions at a root.
        let revision = format!("{sha}^{{commit}}");
        let inv = GitInvocation::new(
            cwd,
            [
                "diff-tree",
                "--root",
                "--diff-merges=first-parent",
                "--no-commit-id",
                "-r",
                "--name-status",
                "-z",
                "-M",
                "--end-of-options",
                &revision,
                "--",
            ],
        )
        .kind(OpKind::Read)
        .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        Ok(parse_name_status_z(&out.stdout))
    }

    pub async fn head_message(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        let inv = GitInvocation::new(cwd, ["log", "-1", "--format=%B"])
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }

    pub async fn current_branch(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<BranchInfo, AppError> {
        let snap = self
            .status_get(cwd, &cwd.display().to_string(), 0, cancel)
            .await?;
        Ok(snap.branch)
    }
}

#[derive(Debug, Clone)]
pub struct RawLogCommit {
    pub sha: String,
    pub parents: Vec<String>,
    pub author: String,
    pub author_email: String,
    pub author_time: i64,
    pub subject: String,
    pub refs: Vec<String>,
}

pub(crate) fn pathspec_nul(paths: &[String]) -> Vec<u8> {
    let mut buf = Vec::new();
    for p in paths {
        buf.extend_from_slice(p.as_bytes());
        buf.push(0);
    }
    buf
}

pub(crate) fn classify_commit_error(err: AppError) -> AppError {
    let stderr = err.git_stderr.clone().unwrap_or_default();
    if stderr.contains("nothing to commit") {
        return AppError::new(ErrorCode::NothingToCommit, "nothing to commit");
    }
    if stderr.to_lowercase().contains("hook")
        || stderr.contains("pre-commit")
        || stderr.contains("commit-msg")
    {
        return AppError::new(ErrorCode::HookFailed, err.message)
            .with_stderr(stderr)
            .with_command(err.command.unwrap_or_default())
            .with_exit_code(err.exit_code.unwrap_or(1));
    }
    err
}

pub(crate) fn looks_like_sha(s: &str) -> bool {
    let len = s.len();
    matches!(len, 40 | 64) && s.chars().all(|c| c.is_ascii_hexdigit())
}

fn parse_blame_porcelain(
    stdout: &[u8],
    cancel: &CancellationToken,
) -> Result<Vec<BlameLine>, AppError> {
    let text = String::from_utf8_lossy(stdout);
    let mut lines = Vec::new();
    let mut current_sha = String::new();
    let mut author = String::new();
    let mut author_time: i64 = 0;
    let mut summary = String::new();
    let mut original_path = None;
    let mut line_no: u32 = 0;
    let mut not_committed = false;

    for (index, raw) in text.lines().enumerate() {
        if index.is_multiple_of(512) && cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "blame cancelled"));
        }
        if raw.starts_with('\t') {
            lines.push(BlameLine {
                line: line_no,
                sha: current_sha.clone(),
                author: author.clone(),
                author_time,
                summary: summary.clone(),
                original_path: original_path.clone(),
                not_committed,
            });
            continue;
        }
        if raw.is_empty() {
            continue;
        }
        let mut parts = raw.split_whitespace();
        let first = parts.next().unwrap_or("");
        if looks_like_sha(first) {
            current_sha = first.to_string();
            // <sha> <orig> <final> [<num>]
            let _orig = parts.next();
            if let Some(final_line) = parts.next() {
                line_no = final_line.parse().unwrap_or(line_no + 1);
            } else {
                line_no += 1;
            }
            not_committed = current_sha.chars().all(|c| c == '0');
            continue;
        }
        if let Some(rest) = raw.strip_prefix("author ") {
            author = rest.to_string();
        } else if let Some(rest) = raw.strip_prefix("author-time ") {
            author_time = rest.parse().unwrap_or(0);
        } else if let Some(rest) = raw.strip_prefix("summary ") {
            summary = rest.to_string();
        } else if let Some(rest) = raw.strip_prefix("filename ") {
            original_path = Some(decode_porcelain_value(rest, true));
        }
    }
    Ok(lines)
}

fn parse_ls_tree_z(stdout: &[u8], prefix: &str) -> Vec<TreeEntry> {
    let text = String::from_utf8_lossy(stdout);
    let mut out = Vec::new();
    for entry in text.split('\0') {
        let entry = entry.trim();
        if entry.is_empty() {
            continue;
        }
        // format: <mode> <type> <object> <size>\t<name>
        let Some((meta, name)) = entry.split_once('\t') else {
            continue;
        };
        let parts: Vec<&str> = meta.split_whitespace().collect();
        if parts.len() < 3 {
            continue;
        }
        let mode = parts[0].to_string();
        let kind = parts[1].to_string();
        let sha = parts[2].to_string();
        let size = if parts.len() >= 4 && parts[3] != "-" {
            parts[3].parse().ok()
        } else {
            None
        };
        let path = format!("{prefix}{name}");
        out.push(TreeEntry {
            name: name.to_string(),
            path,
            kind,
            mode,
            size,
            sha: Some(sha),
        });
    }
    out
}

fn parse_file_history_z(
    stdout: &[u8],
    path: &str,
    offset: u32,
) -> Result<Vec<HistoryCommit>, AppError> {
    let invalid = || {
        AppError::new(
            ErrorCode::GitCommandFailed,
            "invalid file history output from Git",
        )
    };
    if !stdout.is_empty() && stdout.last() != Some(&0) {
        return Err(invalid());
    }
    let text = String::from_utf8_lossy(stdout);
    let mut fields = text.split('\0').peekable();
    let mut commits = Vec::new();
    let mut remaining = offset;
    // Each record has six header fields followed by status/path tuples. Walk
    // borrowed fields so skipped commits do not allocate models or a field index.
    while let Some(sha) = fields.next() {
        if sha.is_empty() {
            continue;
        }
        if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(invalid());
        }
        let parents = fields.next().ok_or_else(invalid)?;
        let author = fields.next().ok_or_else(invalid)?;
        let email = fields.next().ok_or_else(invalid)?;
        let author_time = fields
            .next()
            .ok_or_else(invalid)?
            .parse()
            .map_err(|_| invalid())?;
        let subject = fields.next().ok_or_else(invalid)?;
        let mut commit = (remaining == 0).then(|| HistoryCommit {
            sha: sha.to_string(),
            short_sha: sha.chars().take(7).collect(),
            parents: parents.split_whitespace().map(str::to_string).collect(),
            author: author.to_string(),
            author_email: email.to_string(),
            author_time,
            subject: subject.to_string(),
            path_at_commit: path.to_string(),
            status: None,
            orig_path: None,
        });
        remaining = remaining.saturating_sub(1);
        while fields.peek().is_some_and(|field| !field.is_empty()) {
            // Only trim the status boundary; filenames may contain whitespace,
            // newlines, tabs and record separators and remain separate fields.
            let status = fields.next().ok_or_else(invalid)?.trim_start_matches('\n');
            let code = status.as_bytes().first().copied().ok_or_else(invalid)?;
            if !b"ACDMRTUXB".contains(&code)
                || !status.as_bytes()[1..].iter().all(u8::is_ascii_digit)
            {
                return Err(invalid());
            }
            let first = fields
                .next()
                .filter(|path| !path.is_empty())
                .ok_or_else(invalid)?;
            let (original, current) = if matches!(code, b'R' | b'C') {
                let second = fields
                    .next()
                    .filter(|path| !path.is_empty())
                    .ok_or_else(invalid)?;
                (Some(first), second)
            } else {
                (None, first)
            };
            if let Some(commit) = &mut commit {
                commit.status = Some(char::from(code).to_string());
                commit.path_at_commit = current.to_string();
                commit.orig_path = original.map(str::to_string);
            }
        }
        if let Some(commit) = commit {
            commits.push(commit);
        }
    }
    Ok(commits)
}

pub(crate) fn parse_name_status_z(stdout: &[u8]) -> Vec<ChangedFile> {
    let text = String::from_utf8_lossy(stdout);
    let parts: Vec<&str> = text.split('\0').filter(|s| !s.is_empty()).collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < parts.len() {
        let status = parts[i];
        i += 1;
        if status.starts_with('R') || status.starts_with('C') {
            if i + 1 >= parts.len() {
                break;
            }
            let orig = parts[i];
            let path = parts[i + 1];
            out.push(ChangedFile {
                path: path.to_string(),
                status: status.chars().next().unwrap_or('R').to_string(),
                orig_path: Some(orig.to_string()),
            });
            i += 2;
        } else {
            if i >= parts.len() {
                break;
            }
            out.push(ChangedFile {
                path: parts[i].to_string(),
                status: status.to_string(),
                orig_path: None,
            });
            i += 1;
        }
    }
    out
}

/// Keep pagination and navigation in exactly the same history and order.
fn append_log_filters(args: &mut Vec<String>, filters: &LogFilters) {
    match filters.order {
        LogOrder::Date => args.push("--date-order".into()),
        LogOrder::Topo => args.push("--topo-order".into()),
    }
    if filters.first_parent {
        args.push("--first-parent".into());
    }
    if filters.no_merges {
        args.push("--no-merges".into());
    }
    if let Some(since) = &filters.since {
        if !since.is_empty() {
            args.push(format!("--since={since}"));
        }
    }
    if let Some(until) = &filters.until {
        if !until.is_empty() {
            args.push(format!("--until={until}"));
        }
    }
    let active_text = filters.text.as_deref().filter(|text| !text.is_empty());
    let regex = filters.regex && active_text.is_some();
    if filters.authors.iter().any(|author| !author.is_empty()) || active_text.is_some() {
        args.push(if regex { "-E".into() } else { "-F".into() });
        if !filters.match_case {
            args.push("-i".into());
        }
    }
    for author in filters.authors.iter().filter(|author| !author.is_empty()) {
        if regex {
            let literal: String = author
                .chars()
                .flat_map(|c| {
                    if "\\.^$|()[]{}*+?".contains(c) {
                        Some('\\')
                    } else {
                        None
                    }
                    .into_iter()
                    .chain(std::iter::once(c))
                })
                .collect();
            args.push(format!("--author={literal}"));
        } else {
            args.push(format!("--author={author}"));
        }
    }
    if let Some(text) = active_text {
        args.push(format!("--grep={text}"));
    }
    if filters.revisions.is_empty() {
        args.push("--exclude=refs/gitx/*".into());
        // Stash WIP commits (refs/stash + index/untracked parents) must not
        // pollute History — IDEA never shows them in the Log graph.
        args.push("--exclude=refs/stash".into());
        args.push("--all".into());
    }
    args.push("--end-of-options".into());
    for rev in &filters.revisions {
        if !rev.is_empty() {
            args.push(rev.clone());
        }
    }
    if !filters.paths.is_empty() {
        args.push("--".into());
        args.extend(
            filters
                .paths
                .iter()
                .map(|path| format!(":(top,literal){path}")),
        );
    }
}

pub(crate) const COMMIT_WHITESPACE_ARGS: [&str; 5] =
    ["diff", "--cached", "--check", "--no-ext-diff", "--"];

pub(crate) fn checked_commit() -> CommitResult {
    CommitResult {
        sha: String::new(),
        subject: String::new(),
        amended: false,
        warning: None,
    }
}

pub(crate) fn commit_metadata_args(options: &CommitOptions) -> Result<Vec<String>, AppError> {
    let mut args = Vec::new();
    if let Some(author) = options
        .author
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let valid = author
            .strip_suffix('>')
            .and_then(|s| s.split_once('<'))
            .is_some_and(|(name, email)| {
                !name.trim().is_empty()
                    && !name.contains('>')
                    && !email.is_empty()
                    && email.contains('@')
                    && !email.contains(['<', '>'])
                    && !email.contains(char::is_whitespace)
                    && !author.contains(char::is_control)
            });
        if !valid {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "Enter the author as Name <email@example.com>.",
            ));
        }
        args.push(format!("--author={author}"));
    }
    if let Some(date) = options
        .author_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push(format!("--date={date}"));
    }
    if options.sign_off {
        args.push("--signoff".into());
    }
    Ok(args)
}
