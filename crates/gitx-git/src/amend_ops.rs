//! Prepare older-commit amendments privately, then publish the tip and index.
use crate::{GitInvocation, GitRunner, OpKind};
use gitx_core::{AmendCandidate, AmendTarget, AppError, CommitResult, ErrorCode, RewriteHead};
use std::{
    fs,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tempfile::{TempDir, TempPath};
use tokio_util::sync::CancellationToken;

const LIMIT: &str = "--max-count=20";

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}
fn replay_conflict() -> AppError {
    invalid("This amendment conflicts with another commit. The branch and index were not changed.")
        .with_args(serde_json::json!({ "amendReplayConflict": true }))
}
fn io(error: std::io::Error) -> AppError {
    AppError::new(ErrorCode::FsError, error.to_string())
}
fn text(output: &[u8]) -> String {
    String::from_utf8_lossy(output).trim().to_owned()
}
fn is_oid(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|b| b.is_ascii_hexdigit())
}
pub(crate) fn ensure_idle(git_dir: &Path) -> Result<(), AppError> {
    if [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
        "BISECT_START",
    ]
    .iter()
    .any(|state| git_dir.join(state).exists())
    {
        return Err(AppError::new(
            ErrorCode::OperationInProgress,
            "Finish the current Git operation before amending an earlier commit.",
        ));
    }
    Ok(())
}

struct CommitObject<'a> {
    headers: &'a [u8],
    message: &'a [u8],
}
impl<'a> CommitObject<'a> {
    fn parse(data: &'a [u8]) -> Result<Self, AppError> {
        let boundary = data
            .windows(2)
            .position(|pair| pair == b"\n\n")
            .ok_or_else(|| invalid("Malformed commit object"))?;
        Ok(Self {
            headers: &data[..boundary],
            message: &data[boundary + 2..],
        })
    }
    fn lines(&self) -> impl Iterator<Item = &'a [u8]> {
        self.headers.split(|byte| *byte == b'\n')
    }
    fn get(&self, key: &[u8]) -> Result<&'a [u8], AppError> {
        self.lines()
            .find_map(|line| line.strip_prefix(key))
            .ok_or_else(|| invalid("Missing commit header"))
    }
    fn signed(&self) -> bool {
        self.lines()
            .any(|line| line.starts_with(b"gpgsig ") || line.starts_with(b"gpgsig-sha256 "))
    }
}

impl GitRunner {
    /// Independent of Log filters. Stop at a merge or any known remote-tracking
    /// ancestor (Gitx does not have OpenIDEA's protected branch preference).
    async fn amend_chain(
        &self,
        cwd: &Path,
        head: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<String>, AppError> {
        let out = self
            .run(
                GitInvocation::new(
                    cwd,
                    [
                        "rev-list",
                        "--first-parent",
                        "--parents",
                        LIMIT,
                        head,
                        "--not",
                        "--remotes",
                    ],
                ),
                cancel,
            )
            .await?;
        let history = text(&out.stdout);
        let mut expected = head;
        let mut chain = Vec::new();
        for line in history.lines() {
            let ids: Vec<_> = line.split_whitespace().collect();
            if ids.is_empty() || ids.len() > 2 || ids[0] != expected {
                break;
            }
            chain.push(ids[0].to_owned());
            let Some(parent) = ids.get(1) else {
                break;
            };
            expected = parent;
        }
        Ok(chain)
    }

    pub async fn commit_amend_targets(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<Vec<AmendCandidate>, AppError> {
        self.validate_partial_commit_backend(cwd)?;
        let dir = self.git_dir(cwd, cancel).await?;
        ensure_idle(&dir)?;
        let head = self.rewrite_head(cwd, cancel).await?;
        let chain = self.amend_chain(cwd, &head.oid, cancel).await?;
        let mut result = Vec::new();
        if chain.len() > 1 {
            let mut args = vec![
                "show".to_owned(),
                "--no-patch".into(),
                "--format=%H%x00%s%x00%B".into(),
                "-z".into(),
            ];
            args.extend(chain.into_iter().skip(1));
            let out = self
                .run(
                    GitInvocation::new(cwd, args).stdout_limit(2 * 1024 * 1024),
                    cancel,
                )
                .await?;
            if out.stdout_bytes != out.stdout.len() as u64 {
                return Err(invalid(
                    "Commit messages are too large to list amend targets.",
                ));
            }
            let fields: Vec<_> = out
                .stdout
                .strip_suffix(b"\0")
                .unwrap_or(&out.stdout)
                .split(|b| *b == 0)
                .collect();
            for row in fields.chunks_exact(3) {
                let oid = text(row[0]);
                if !is_oid(&oid) {
                    return Err(invalid("Invalid amend target list"));
                }
                result.push(AmendCandidate {
                    target: AmendTarget {
                        oid,
                        expected_head: head.clone(),
                        use_staged: false,
                    },
                    subject: text(row[1]),
                    message: text(row[2]),
                });
            }
        }
        Ok(result)
    }

    pub(crate) async fn validate_amend_target(
        &self,
        cwd: &Path,
        git_dir: &Path,
        target: &AmendTarget,
        cancel: &CancellationToken,
    ) -> Result<Vec<String>, AppError> {
        ensure_idle(git_dir)?;
        let head = self.rewrite_head(cwd, cancel).await?;
        let RewriteHead { oid, symbolic_ref } = &target.expected_head;
        if &head.oid != oid
            || &head.symbolic_ref != symbolic_ref
            || !is_oid(&target.oid)
            || target.oid == *oid
        {
            return Err(invalid(
                "The branch or HEAD changed. Choose the commit to amend again.",
            ));
        }
        let mut chain = self.amend_chain(cwd, oid, cancel).await?;
        let Some(position) = chain.iter().position(|commit| commit == &target.oid) else {
            return Err(invalid(
                "Cannot amend across a merge or a published commit. Choose a recent local commit.",
            ));
        };
        chain.truncate(position + 1);
        chain.reverse();
        Ok(chain)
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn publish_earlier_amend(
        &self,
        cwd: &Path,
        git_dir: &Path,
        target: &AmendTarget,
        commit_index: &Path,
        result_index: TempPath,
        original_index: Option<&[u8]>,
        planned_tree: &[u8],
        mut args: Vec<String>,
        pending: TempDir,
        keep_author: bool,
        keep_date: bool,
        cancel: &CancellationToken,
    ) -> Result<CommitResult, AppError> {
        let chain = self
            .validate_amend_target(cwd, git_dir, target, cancel)
            .await?;
        let head = &target.expected_head.oid;
        let reference = target
            .expected_head
            .symbolic_ref
            .as_deref()
            .unwrap_or("HEAD");
        let mut originals = Vec::new();
        for oid in &chain {
            let raw = self
                .run(GitInvocation::new(cwd, ["cat-file", "commit", oid]), cancel)
                .await?
                .stdout;
            if CommitObject::parse(&raw)?.signed() {
                return Err(invalid("Amending this range would invalidate a commit signature. No branch or index was changed."));
            }
            originals.push(raw);
        }
        match self
            .run(
                GitInvocation::new(cwd, ["config", "--type=bool", "--get", "commit.gpgsign"]),
                cancel,
            )
            .await
        {
            Ok(out) if text(&out.stdout) == "true" => {
                return Err(invalid(
                    "Earlier amend is not available when automatic commit signing is enabled.",
                ))
            }
            Ok(_) => (),
            Err(error) if error.exit_code == Some(1) => (),
            Err(error) => return Err(error),
        }
        let common = self.git_common_dir(cwd, cancel).await?;
        let scratch = pending.path().join("scratch");
        fs::create_dir(&scratch).map_err(io)?;
        fs::write(scratch.join("HEAD"), format!("{head}\n")).map_err(io)?;
        if git_dir.join("config.worktree").is_file() {
            fs::copy(
                git_dir.join("config.worktree"),
                scratch.join("config.worktree"),
            )
            .map_err(io)?;
        }
        // Only this detached scratch HEAD advances during `git commit`. Reuse
        // Git's hook and message processing, but never allow hook-staged changes.
        let isolated = |args: Vec<String>| {
            GitInvocation::new(cwd, args)
                .env("GIT_DIR", scratch.to_string_lossy())
                .env("GIT_COMMON_DIR", common.to_string_lossy())
                .env("GIT_WORK_TREE", cwd.to_string_lossy())
                .env("GIT_INDEX_FILE", commit_index.to_string_lossy())
                .kind(OpKind::Write)
        };
        args.extend(["--allow-empty".into(), "--no-gpg-sign".into()]);
        self.run(
            isolated(args).timeout(Some(Duration::from_secs(120))),
            cancel,
        )
        .await
        .map_err(crate::ops::classify_commit_error)?;
        let selected = self
            .run(
                isolated(vec!["cat-file".into(), "commit".into(), "HEAD".into()]),
                cancel,
            )
            .await?
            .stdout;
        let selected = CommitObject::parse(&selected)?;
        if selected.get(b"tree ")? != text(planned_tree).as_bytes()
            || selected.get(b"parent ")? != head.as_bytes()
        {
            return Err(invalid(
                "A hook changed the prepared commit. The branch and index were not changed.",
            ));
        }
        let target_object = CommitObject::parse(&originals[0])?;
        let replay_index = pending.path().join("replay-index");
        let replay: Result<(String, String), AppError> = async {
            let mut tree = self
                .replay_amend_patch(
                    cwd,
                    &replay_index,
                    &target.oid,
                    head,
                    &text(planned_tree),
                    cancel,
                )
                .await?;
            let mut rewritten = self
                .write_amended_object(
                    cwd,
                    &tree,
                    None,
                    &target_object,
                    Some((&selected, keep_author, keep_date)),
                    cancel,
                )
                .await?;
            let amended_oid = rewritten.clone();
            for (i, original) in originals.iter().enumerate().skip(1) {
                tree = self
                    .replay_amend_patch(
                        cwd,
                        &replay_index,
                        &rewritten,
                        &chain[i - 1],
                        &chain[i],
                        cancel,
                    )
                    .await?;
                rewritten = self
                    .write_amended_object(
                        cwd,
                        &tree,
                        Some(&rewritten),
                        &CommitObject::parse(original)?,
                        None,
                        cancel,
                    )
                    .await?;
            }
            if tree != text(planned_tree) {
                return Err(replay_conflict());
            }
            Ok((amended_oid, rewritten))
        }
        .await;
        let (amended_oid, rewritten) = match replay {
            Ok(rewritten) => rewritten,
            Err(mut error)
                if error
                    .args
                    .as_ref()
                    .and_then(|a| a.get("amendReplayConflict"))
                    .is_some() =>
            {
                self.validate_amend_target(cwd, git_dir, target, cancel)
                    .await?;
                if super::partial_commit::index_bytes(&git_dir.join("index"))?.as_deref()
                    != original_index
                {
                    return Err(invalid("The index changed while preparing the amendment."));
                }
                let subject = format!("amend! {}", target.oid);
                let mut commit = selected.headers.to_vec();
                commit.extend_from_slice(format!("\n\n{subject}\n\n").as_bytes());
                commit.extend_from_slice(selected.message);
                let token = self
                    .prepare_amend_recovery(
                        cwd,
                        git_dir,
                        crate::amend_recovery::PreparedAmend {
                            head: &target.expected_head,
                            subject,
                            tree: &text(planned_tree),
                            commit,
                            original_index: &pending.path().join("original-index"),
                            result_index: &result_index,
                        },
                        cancel,
                    )
                    .await?;
                error.args = Some(serde_json::json!({ "preparedAmendToken": token }));
                return Err(error);
            }
            Err(error) => return Err(error),
        };
        let subject = self
            .run(
                GitInvocation::new(cwd, ["show", "-s", "--format=%s", &amended_oid]),
                cancel,
            )
            .await?;
        self.validate_amend_target(cwd, git_dir, target, cancel)
            .await?;
        let index = git_dir.join("index");
        if super::partial_commit::index_bytes(&index)?.as_deref() != original_index {
            return Err(invalid("The index changed while preparing the amendment."));
        }
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let backup = format!("refs/gitx/backup/amend-earlier-{time}");
        self.run(
            GitInvocation::new(cwd, ["update-ref", &backup, head]).kind(OpKind::Write),
            cancel,
        )
        .await?;
        // Make the short publication/rollback section non-cancellable.
        let publish = CancellationToken::new();
        self.run(
            GitInvocation::new(
                cwd,
                [
                    "update-ref",
                    "--no-deref",
                    "-m",
                    "amend earlier commit",
                    reference,
                    &rewritten,
                    head,
                ],
            )
            .kind(OpKind::Write),
            &publish,
        )
        .await?;
        let mut result = CommitResult {
            sha: amended_oid,
            subject: text(&subject.stdout),
            amended: true,
            warning: None,
        };
        if let Err(error) = result_index.persist(&index) {
            let rollback = self
                .run(
                    GitInvocation::new(
                        cwd,
                        [
                            "update-ref",
                            "--no-deref",
                            "-m",
                            "restore after amend index write failed",
                            reference,
                            head,
                            &rewritten,
                        ],
                    )
                    .kind(OpKind::Write),
                    &publish,
                )
                .await;
            if rollback.is_ok() {
                return Err(AppError::new(
                    ErrorCode::FsError,
                    format!(
                        "Could not update the index; the previous branch tip was restored: {error}"
                    ),
                ));
            }
            let _ = error.path.keep();
            let retained = pending.keep();
            result.warning = Some(format!("Could not update the index or restore the previous tip. Original tip: {backup}; review recovery files in {} before retrying.", retained.display()));
        }
        Ok(result)
    }

    async fn replay_amend_patch(
        &self,
        cwd: &Path,
        index: &Path,
        onto: &str,
        before: &str,
        after: &str,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        let invoke = |args: &[&str]| {
            GitInvocation::new(cwd, args.iter().copied())
                .env("GIT_INDEX_FILE", index.to_string_lossy())
                .kind(OpKind::Write)
        };
        self.run(invoke(&["read-tree", "--reset", onto]), cancel)
            .await?;
        let patch = self
            .run(
                GitInvocation::new(
                    cwd,
                    [
                        "diff",
                        "--binary",
                        "--full-index",
                        "--no-ext-diff",
                        "--no-textconv",
                        "--no-renames",
                        "--src-prefix=a/",
                        "--dst-prefix=b/",
                        before,
                        after,
                        "--",
                    ],
                )
                .stdout_limit(64 * 1024 * 1024),
                cancel,
            )
            .await?;
        if patch.stdout_bytes != patch.stdout.len() as u64 {
            return Err(invalid(
                "The amendment patch is too large to replay safely.",
            ));
        }
        if !patch.stdout.is_empty() {
            if let Err(error) = self
                .run(
                    invoke(&["apply", "--cached", "--3way", "--whitespace=nowarn", "-"])
                        .stdin(patch.stdout),
                    cancel,
                )
                .await
            {
                if error.exit_code == Some(1) {
                    let unmerged = self
                        .run(
                            invoke(&["ls-files", "--unmerged", "-z"]).stdout_limit(1),
                            cancel,
                        )
                        .await?;
                    if unmerged.stdout_bytes > 0 {
                        return Err(replay_conflict());
                    }
                }
                return Err(error);
            }
        }
        let out = self.run(invoke(&["write-tree"]), cancel).await?;
        Ok(text(&out.stdout))
    }

    async fn write_amended_object(
        &self,
        cwd: &Path,
        tree: &str,
        parent: Option<&str>,
        original: &CommitObject<'_>,
        edit: Option<(&CommitObject<'_>, bool, bool)>,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        let mut data = format!("tree {tree}\n").into_bytes();
        let message = if let Some((selected, keep_author, keep_date)) = edit {
            for line in original.lines().filter(|line| line.starts_with(b"parent ")) {
                data.extend_from_slice(line);
                data.push(b'\n');
            }
            let old_author = original.get(b"author ")?;
            let new_author = selected.get(b"author ")?;
            let divide = |author: &[u8]| {
                author
                    .windows(2)
                    .rposition(|pair| pair == b"> ")
                    .map(|i| i + 2)
                    .ok_or_else(|| invalid("Invalid commit author"))
            };
            let (old_at, new_at) = (divide(old_author)?, divide(new_author)?);
            data.extend_from_slice(b"author ");
            data.extend_from_slice(if keep_author {
                &old_author[..old_at]
            } else {
                &new_author[..new_at]
            });
            data.extend_from_slice(if keep_date {
                &old_author[old_at..]
            } else {
                &new_author[new_at..]
            });
            data.push(b'\n');
            for line in selected
                .lines()
                .filter(|line| line.starts_with(b"committer ") || line.starts_with(b"encoding "))
            {
                data.extend_from_slice(line);
                data.push(b'\n');
            }
            selected.message
        } else {
            for line in original.lines() {
                if line.starts_with(b"tree ") {
                    continue;
                }
                if line.starts_with(b"parent ") {
                    data.extend_from_slice(
                        format!(
                            "parent {}",
                            parent.ok_or_else(|| invalid("Missing replay parent"))?
                        )
                        .as_bytes(),
                    );
                } else {
                    data.extend_from_slice(line);
                }
                data.push(b'\n');
            }
            original.message
        };
        data.push(b'\n');
        data.extend_from_slice(message);
        let out = self
            .run(
                GitInvocation::new(cwd, ["hash-object", "-t", "commit", "-w", "--stdin"])
                    .kind(OpKind::Write)
                    .stdin(data),
                cancel,
            )
            .await?;
        Ok(text(&out.stdout))
    }
}
