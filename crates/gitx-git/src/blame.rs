//! Grouped line attribution. Git sends metadata and ranges, never the file body.
use crate::ops::looks_like_sha;
use crate::paths::decode_porcelain_value;
use crate::{GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, BlameLine, BlameResult, ErrorCode};
use std::{collections::HashMap, path::Path};
use tokio_util::sync::CancellationToken;

const BLAME_LIMIT: usize = 32 * 1024 * 1024;

impl GitRunner {
    pub async fn blame_file(
        &self,
        cwd: &Path,
        path: &str,
        rev: &str,
        ignore_whitespace: bool,
        cancel: &CancellationToken,
    ) -> Result<BlameResult, AppError> {
        self.read_blame(cwd, path, rev, ignore_whitespace, false, cancel)
            .await
    }

    /// Grouped callers keep each Git range intact. The default API still
    /// supplies one record per line for callers that index into the result.
    pub async fn read_blame(
        &self,
        cwd: &Path,
        path: &str,
        rev: &str,
        ignore_whitespace: bool,
        grouped: bool,
        cancel: &CancellationToken,
    ) -> Result<BlameResult, AppError> {
        if rev.starts_with('-') {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "invalid blame revision",
            ));
        }
        let mut args = vec!["blame".to_string(), "--incremental".into()];
        if ignore_whitespace {
            args.push("-w".into());
        }
        if !rev.is_empty() && !rev.eq_ignore_ascii_case("WORKTREE") {
            args.push(rev.to_string());
        }
        args.push("--".into());
        args.push(path.to_string());

        let inv = GitInvocation::new(cwd, args)
            .stdout_limit(BLAME_LIMIT)
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone())
            .timeout(Some(std::time::Duration::from_secs(120)));
        let out = self.run(inv, cancel).await?;

        if out.stdout_bytes > out.stdout.len() as u64 {
            return Err(too_large());
        }
        // Expanding and ordering ranges can outlive the Git process.
        // Keep the async runtime free to receive cancellation during that work.
        let token = cancel.clone();
        let lines =
            tokio::task::spawn_blocking(move || parse_incremental(&out.stdout, grouped, &token))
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
}

fn too_large() -> AppError {
    AppError::new(ErrorCode::InvalidArgument, "Blame output too large")
}

fn malformed() -> AppError {
    AppError::new(
        ErrorCode::GitCommandFailed,
        "Invalid incremental blame output",
    )
}

fn check_cancelled(cancel: &CancellationToken) -> Result<(), AppError> {
    if cancel.is_cancelled() {
        return Err(AppError::new(ErrorCode::Cancelled, "blame cancelled"));
    }
    Ok(())
}

#[derive(Default)]
struct Commit<'a> {
    author: &'a str,
    time: i64,
    summary: &'a str,
}

// Incremental blame emits ranges in discovery order. Author data appears once
// per object, but the source filename belongs to each individual range.
fn parse_incremental(
    stdout: &[u8],
    grouped: bool,
    cancel: &CancellationToken,
) -> Result<Vec<BlameLine>, AppError> {
    check_cancelled(cancel)?;
    let text = String::from_utf8_lossy(stdout);
    let mut records = text.lines();
    let mut commits = HashMap::<&str, Commit>::new();
    let mut lines = Vec::new();
    let mut remaining = BLAME_LIMIT;
    while let Some(header) = records.next() {
        check_cancelled(cancel)?;
        let mut fields = header.split_ascii_whitespace();
        let sha = fields
            .next()
            .filter(|s| looks_like_sha(s))
            .ok_or_else(malformed)?;
        let mut positive = || fields.next()?.parse::<u32>().ok().filter(|n| *n > 0);
        let _original = positive().ok_or_else(malformed)?;
        let first = positive().ok_or_else(malformed)?;
        let count = positive().ok_or_else(malformed)?;
        first.checked_add(count).ok_or_else(malformed)?;
        if fields.next().is_some() {
            return Err(malformed());
        }
        let commit = commits.entry(sha).or_default();
        let path = loop {
            let field = records.next().ok_or_else(malformed)?;
            if let Some(value) = field.strip_prefix("filename ") {
                break decode_porcelain_value(value, true);
            } else if let Some(value) = field.strip_prefix("author ") {
                commit.author = value;
            } else if let Some(value) = field.strip_prefix("author-time ") {
                commit.time = value.parse().unwrap_or(0);
            } else if let Some(value) = field.strip_prefix("summary ") {
                commit.summary = value;
            }
        };

        // A tiny range record can represent millions of editor rows. Bound
        // the actual returned records before allocating, including expansion
        // for callers that request one record per line.
        let stored = if grouped { 1 } else { count };
        let row_bytes = size_of::<BlameLine>()
            + sha.len()
            + path.len()
            + commit.author.len()
            + commit.summary.len();
        let bytes = row_bytes
            .checked_mul(stored as usize)
            .ok_or_else(too_large)?;
        remaining = remaining.checked_sub(bytes).ok_or_else(too_large)?;
        lines.reserve(stored as usize);
        let not_committed = sha.bytes().all(|b| b == b'0');
        for line in first..first + stored {
            if line.is_multiple_of(512) {
                check_cancelled(cancel)?;
            }
            lines.push(BlameLine {
                line,
                line_count: (grouped && count > 1).then_some(count),
                sha: sha.to_owned(),
                author: commit.author.to_owned(),
                author_time: commit.time,
                summary: commit.summary.to_owned(),
                original_path: Some(path.clone()),
                not_committed,
            });
        }
    }
    check_cancelled(cancel)?;
    lines.sort_unstable_by_key(|line| line.line);
    let mut next = 1;
    for row in &lines {
        if row.line != next {
            return Err(malformed());
        }
        // The end of each range was checked for overflow when parsing.
        next = row.line + row.line_count.unwrap_or(1);
    }
    check_cancelled(cancel)?;
    Ok(lines)
}
