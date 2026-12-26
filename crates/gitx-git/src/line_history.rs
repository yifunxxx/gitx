//! Editor line history. Only the mapped range and immutable commit go to Git.
//! In particular, never put the user's unsaved text in a command or a temp file.
use crate::ops::{looks_like_sha, parse_name_status_z};
use crate::paths::{decode_porcelain_value, resolve_worktree_file};
use crate::{GitInvocation, GitRunner};
use gitx_core::{
    AppError, DiffHunk, ErrorCode, HistoryCommit, LineHistoryAnchor, LineHistoryPage,
    LineHistoryQuery, LineRevision,
};
use gitx_diff::{compute_hunks, normalize_newlines, selection_in_base, TOO_LARGE_BYTES};
use std::{path::Path, time::Duration};
use tokio_util::sync::CancellationToken;

const PAGE: usize = 100;
const MAX_LINES: usize = 250_000;
const PAGE_BYTES: usize = 4 * 1024 * 1024;
const OUTPUT_LIMIT: usize = 32 * 1024 * 1024;
// Six NUL-delimited metadata fields, then a patch. Git allows arbitrary
// punctuation and control characters (including record separators) in subjects.
const FORMAT: &str = "--format=%x00%H%x00%P%x00%an%x00%ae%x00%at%x00%s%x00";

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

fn too_large() -> AppError {
    invalid("Line history selection too large")
}

impl GitRunner {
    pub async fn line_history(
        &self,
        cwd: &Path,
        query: LineHistoryQuery,
        cancel: &CancellationToken,
    ) -> Result<LineHistoryPage, AppError> {
        let (anchor, local, offset) = match query {
            LineHistoryQuery::Editor {
                file,
                start,
                end,
                text,
            } => {
                resolve_worktree_file(cwd, &file)?;
                if text.len() > TOO_LARGE_BYTES {
                    return Err(too_large());
                }
                if start == 0 || start > end || text.contains('\0') {
                    return Err(invalid("Invalid line history selection"));
                }
                let (anchor, local) = self
                    .line_anchor(cwd, file, start, end, text, cancel)
                    .await?;
                (anchor, local, 0)
            }
            LineHistoryQuery::Older { anchor, offset } => {
                resolve_worktree_file(cwd, &anchor.file)?;
                if !looks_like_sha(&anchor.sha)
                    || anchor.start == 0
                    || anchor.end < anchor.start
                    || offset == 0
                {
                    return Err(invalid("Invalid line history anchor"));
                }
                (Some(anchor), Vec::new(), offset)
            }
        };
        let Some(at) = &anchor else {
            return Ok(LineHistoryPage {
                anchor,
                local,
                revisions: vec![],
                truncated: false,
            });
        };
        // --skip is applied after Git traces the range through its ancestors,
        // keeping earlier path names and line offsets across page boundaries.
        let range = format!("-L{},{}:{}", at.start, at.end, at.file);
        let args = [
            "-c",
            "diff.suppressBlankEmpty=false",
            "log",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-notes",
            "--no-show-signature",
            "--no-decorate",
            "--encoding=UTF-8",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--find-renames",
            FORMAT,
            &format!("--skip={offset}"),
            &format!("--max-count={}", PAGE + 1),
            &range,
            &at.sha,
        ];
        let out = self
            .run(
                GitInvocation::new(cwd, args)
                    .stdout_limit(OUTPUT_LIMIT)
                    .timeout(Some(Duration::from_secs(120))),
                cancel,
            )
            .await?;
        let (revisions, truncated) = parse_revisions(
            &out.stdout,
            out.stdout_bytes > out.stdout.len() as u64,
            &at.file,
            cancel,
        )?;
        Ok(LineHistoryPage {
            anchor,
            local,
            revisions,
            truncated,
        })
    }

    async fn line_anchor(
        &self,
        cwd: &Path,
        mut file: String,
        start: u32,
        end: u32,
        text: String,
        cancel: &CancellationToken,
    ) -> Result<(Option<LineHistoryAnchor>, Vec<DiffHunk>), AppError> {
        let sha = match self.resolve_revision(cwd, "HEAD", cancel).await {
            Ok(id) => id,
            Err(e) if e.exit_code == Some(128) && self.head_is_unborn(cwd, cancel).await? => {
                return map_editor(String::new(), file, start, end, &text, &[]);
            }
            Err(e) => return Err(e),
        };
        let mut blob = self
            .read_preview_blob(cwd, &sha, &file, true, cancel)
            .await?;
        if blob.is_none() {
            // The destination of a staged rename doesn't exist at HEAD yet.
            // Ask the index, not a previously captured status or a guessed path.
            let args = [
                "diff",
                "--cached",
                "--name-status",
                "-z",
                "-M",
                "--diff-filter=R",
                &sha,
                "--",
            ];
            let out = self
                .run(
                    GitInvocation::new(cwd, args).stdout_limit(OUTPUT_LIMIT),
                    cancel,
                )
                .await?;
            if out.stdout_bytes > out.stdout.len() as u64 {
                return Err(too_large());
            }
            if let Some(old) = parse_name_status_z(&out.stdout)
                .into_iter()
                .find(|entry| entry.path == file)
                .and_then(|entry| entry.orig_path)
            {
                file = old;
                blob = self
                    .read_preview_blob(cwd, &sha, &file, false, cancel)
                    .await?;
            }
        }
        let (bytes, size) = blob.unwrap_or_default();
        if size > TOO_LARGE_BYTES as u64 {
            return Err(too_large());
        }
        if bytes.contains(&0) {
            return Err(invalid("Binary line history"));
        }
        map_editor(sha, file, start, end, &text, &bytes)
    }
}

fn map_editor(
    sha: String,
    file: String,
    start: u32,
    end: u32,
    text: &str,
    bytes: &[u8],
) -> Result<(Option<LineHistoryAnchor>, Vec<DiffHunk>), AppError> {
    let base = String::from_utf8_lossy(bytes);
    let base = normalize_newlines(&base);
    let current = normalize_newlines(text);
    // Avoid building line tables for the common clean-editor case. A file
    // consisting entirely of newlines can have millions of lines below 5 MiB.
    if base == current {
        if current.lines().nth((end - 1) as usize).is_none() {
            return Err(invalid("Invalid line history selection"));
        }
        return Ok((
            Some(LineHistoryAnchor {
                sha,
                file,
                start,
                end,
            }),
            Vec::new(),
        ));
    }
    if base.lines().nth(MAX_LINES).is_some() || current.lines().nth(MAX_LINES).is_some() {
        return Err(too_large());
    }
    let old: Vec<_> = base.lines().collect();
    let new: Vec<_> = current.lines().collect();
    let selected = (start - 1) as usize..end as usize;
    let mapped = selection_in_base(&old, &new, selected.clone())
        .ok_or_else(|| invalid("Invalid line history selection"))?;
    let anchor = (!mapped.is_empty()).then(|| LineHistoryAnchor {
        sha,
        file,
        start: mapped.start as u32 + 1,
        end: mapped.end as u32,
    });
    let before = &old[mapped.clone()];
    let after = &new[selected];
    let mut local = Vec::new();
    if before.len() + after.len() > MAX_LINES {
        return Err(too_large());
    }
    if before != after {
        // Keep blank lines distinct from an empty side. Shift hunk coordinates
        // back to the full documents so the preview shows real line numbers.
        let block = |lines: &[&str]| {
            let mut s = lines.join("\n");
            if !lines.is_empty() {
                s.push('\n');
            }
            s
        };
        local = compute_hunks(
            Some(&block(before)),
            Some(&block(after)),
            &Default::default(),
        );
        for h in &mut local {
            h.old_start += mapped.start as u32;
            h.new_start += start - 1;
            h.header = format!(
                "@@ -{},{} +{},{} @@",
                h.old_start, h.old_lines, h.new_start, h.new_lines
            );
        }
    }
    Ok((anchor, local))
}

fn malformed() -> AppError {
    AppError::new(ErrorCode::Internal, "Invalid Git line history output")
}

fn parse_revisions(
    bytes: &[u8],
    clipped: bool,
    path: &str,
    cancel: &CancellationToken,
) -> Result<(Vec<LineRevision>, bool), AppError> {
    let text = String::from_utf8_lossy(bytes);
    let mut records = text.split('\0').peekable();
    if !records.next().is_some_and(|start| start.trim().is_empty()) {
        return Err(malformed());
    }
    let mut revisions = Vec::new();
    let mut lines_left = MAX_LINES;
    let mut bytes_left = PAGE_BYTES;
    while records.peek().is_some() {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        // If the output budget cut a record, resume there on the next page.
        // Never show a truncated patch as a complete change.
        if revisions.len() == PAGE || (clipped && records.clone().nth(7).is_none()) {
            if revisions.is_empty() {
                return Err(too_large());
            }
            return Ok((revisions, true));
        }
        let mut field = || records.next().ok_or_else(malformed);
        let sha = field()?;
        if !looks_like_sha(sha) {
            return Err(malformed());
        }
        let mut commit = HistoryCommit {
            sha: sha.to_string(),
            short_sha: sha[..7].to_string(),
            parents: field()?
                .split_ascii_whitespace()
                .map(str::to_owned)
                .collect(),
            author: field()?.to_string(),
            author_email: field()?.to_string(),
            author_time: field()?.parse().map_err(|_| malformed())?,
            subject: field()?.to_string(),
            path_at_commit: path.to_string(),
            orig_path: None,
            status: None,
        };
        let patch = field()?;
        let count = patch.lines().count();
        // Bound the usual IPC payload and let one larger change through on
        // its own page. The byte and row ceilings also protect sparse files.
        if count > lines_left || (!revisions.is_empty() && patch.len() > bytes_left) {
            if revisions.is_empty() {
                return Err(too_large());
            }
            return Ok((revisions, true));
        }
        lines_left -= count;
        bytes_left = bytes_left.saturating_sub(patch.len());
        let hunks = parse_patch(patch, &mut commit)?;
        revisions.push(LineRevision { commit, hunks });
    }
    Ok((revisions, false))
}

fn patch_range(value: &str, sign: char) -> Option<(u32, u32)> {
    let range = value.strip_prefix(sign)?;
    let (start, len) = range.split_once(',').unwrap_or((range, "1"));
    Some((start.parse().ok()?, len.parse().ok()?))
}

fn patch_path(value: &str, prefix: &str) -> Option<String> {
    let value = decode_porcelain_value(value, true);
    value.strip_prefix(prefix).map(str::to_owned)
}

fn parse_patch(patch: &str, commit: &mut HistoryCommit) -> Result<Vec<DiffHunk>, AppError> {
    let mut hunks = Vec::new();
    let mut lines = patch.lines();
    let mut old_path = None;
    // A merge can have a header but no patch. Keep it in the list. Consume
    // hunks by counts: actual source text may itself look like a file header.
    while let Some(line) = lines.next() {
        if let Some(name) = line.strip_prefix("--- ") {
            old_path = patch_path(name, "a/");
        } else if let Some(name) = line.strip_prefix("+++ ") {
            if let Some(path) = patch_path(name, "b/") {
                commit.orig_path = old_path.take().filter(|old| old != &path);
                commit.path_at_commit = path;
            }
        } else if let Some(header) = line.strip_prefix("@@ ") {
            let mut parts = header.split_ascii_whitespace();
            let (old_start, old_lines) = parts
                .next()
                .and_then(|p| patch_range(p, '-'))
                .ok_or_else(malformed)?;
            let (new_start, new_lines) = parts
                .next()
                .and_then(|p| patch_range(p, '+'))
                .ok_or_else(malformed)?;
            let mut body = Vec::new();
            let (mut old, mut new) = (old_lines, new_lines);
            while old > 0 || new > 0 {
                let row = lines.next().ok_or_else(malformed)?;
                match row.as_bytes().first() {
                    Some(b'-') if old > 0 => old -= 1,
                    Some(b'+') if new > 0 => new -= 1,
                    Some(b' ') if old > 0 && new > 0 => {
                        old -= 1;
                        new -= 1;
                    }
                    Some(b'\\') => continue,
                    _ => return Err(malformed()),
                }
                body.push(row.to_owned());
            }
            hunks.push(DiffHunk {
                index: hunks.len() as u32,
                header: line.to_string(),
                old_start,
                old_lines,
                new_start,
                new_lines,
                lines: body,
            });
        }
    }
    Ok(hunks)
}
