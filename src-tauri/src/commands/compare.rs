use crate::state::AppState;
use gitx_core::{
    AppError, CombinedDiffResult, DiffFileResult, DiffRefsResult, ErrorCode, IgnoreWhitespace,
};
use gitx_diff::{
    compute_hunks, decode_lossy, eol_mismatch as texts_eol_mismatch, is_probably_binary, too_large,
    DiffComputeOptions,
};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::PathBuf;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffRefsReq {
    pub repo_id: String,
    pub path: String,
    pub left: String,
    pub right: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffFileAtReq {
    pub repo_id: String,
    pub path: String,
    pub file_path: String,
    /// Revision / side: HEAD | INDEX | WORKTREE | <sha-or-ref>
    pub left_rev: String,
    pub right_rev: String,
    /// Optional rename-follow path on the left side.
    #[serde(default)]
    pub left_path: Option<String>,
    #[serde(default)]
    pub right_path: Option<String>,
    #[serde(default)]
    pub ignore_whitespace: IgnoreWhitespace,
    /// When false, omit full file texts (collapsed Diff only needs hunks).
    #[serde(default = "default_include_texts_at")]
    pub include_texts: bool,
}

fn default_include_texts_at() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CombinedDiffReq {
    pub repo_id: String,
    pub path: String,
    /// Commit sha, or left..right for range; empty right means commit vs its first parent / empty tree.
    pub left: String,
    #[serde(default)]
    pub right: Option<String>,
    #[serde(default)]
    pub ignore_whitespace: IgnoreWhitespace,
    #[serde(default = "default_combined_limit")]
    pub limit: u32,
}

fn default_combined_limit() -> u32 {
    50
}

#[tauri::command]
#[specta::specta]
pub async fn diff_refs(
    state: State<'_, AppState>,
    req: DiffRefsReq,
) -> Result<DiffRefsResult, AppError> {
    let git = state.git.read().await;
    diff_refs_with_git(&git, req).await
}

async fn diff_refs_with_git(
    git: &gitx_git::GitRunner,
    req: DiffRefsReq,
) -> Result<DiffRefsResult, AppError> {
    let cwd = PathBuf::from(&req.path);
    if req.left.is_empty() {
        return Err(AppError::new(ErrorCode::FsError, "left revision required"));
    }
    let cancel = CancellationToken::new();
    // Direction is explicit: swapping or selecting revisions must not be
    // overridden by author dates, which need not follow ancestry either.
    let left = req.left;
    let right = req.right;
    let files = git
        .diff_refs_name_status(&cwd, &left, &right, &cancel)
        .await?;
    Ok(DiffRefsResult { left, right, files })
}

#[tauri::command]
#[specta::specta]
pub async fn diff_file_at(
    state: State<'_, AppState>,
    req: DiffFileAtReq,
) -> Result<DiffFileResult, AppError> {
    let cwd = PathBuf::from(&req.path);
    if req.file_path.is_empty() {
        return Err(AppError::new(ErrorCode::FsError, "empty file path"));
    }
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let left_path = req
        .left_path
        .clone()
        .unwrap_or_else(|| req.file_path.clone());
    let right_path = req
        .right_path
        .clone()
        .unwrap_or_else(|| req.file_path.clone());
    let left_rev = req.left_rev.clone();
    let right_rev = req.right_rev.clone();

    let (left_bytes, right_bytes) = tokio::try_join!(
        git.read_diff_blob_at(&cwd, &left_rev, &left_path, &cancel),
        git.read_diff_blob_at(&cwd, &right_rev, &right_path, &cancel),
    )?;

    let binary = left_bytes.as_ref().is_some_and(|b| is_probably_binary(b))
        || right_bytes.as_ref().is_some_and(|b| is_probably_binary(b));
    let large = too_large(left_bytes.as_deref()) || too_large(right_bytes.as_deref());
    let left_label = rev_label(&req.left_rev);
    let right_label = rev_label(&req.right_rev);

    if binary || large {
        return Ok(DiffFileResult {
            path: req.file_path,
            left_label,
            right_label,
            left_text: None,
            right_text: None,
            binary,
            too_large: large,
            hunks: Vec::new(),
            encoding: "utf-8".into(),
            eol_mismatch: false,
            stage_token: None,
        });
    }

    let left_text = decode_lossy(left_bytes.as_deref());
    let right_text = decode_lossy(right_bytes.as_deref());
    let eol_mismatch = texts_eol_mismatch(
        left_text.as_deref().unwrap_or(""),
        right_text.as_deref().unwrap_or(""),
    );
    let ignore = req.ignore_whitespace;
    let left_for_diff = left_text.clone();
    let right_for_diff = right_text.clone();
    let hunks = tokio::task::spawn_blocking(move || {
        compute_hunks(
            left_for_diff.as_deref(),
            right_for_diff.as_deref(),
            &DiffComputeOptions {
                ignore_whitespace: ignore,
            },
        )
    })
    .await
    .map_err(|e| AppError::new(ErrorCode::Internal, format!("diff join: {e}")))?;

    Ok(DiffFileResult {
        path: req.file_path,
        left_label,
        right_label,
        left_text: if req.include_texts { left_text } else { None },
        right_text: if req.include_texts { right_text } else { None },
        binary: false,
        too_large: false,
        hunks,
        encoding: "utf-8".into(),
        eol_mismatch,
        stage_token: None,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn diff_combined(
    state: State<'_, AppState>,
    req: CombinedDiffReq,
) -> Result<CombinedDiffResult, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let left = req.left.clone();
    let right = req
        .right
        .clone()
        .unwrap_or_else(|| format!("{}^", req.left));

    git.combined_diff(
        &cwd,
        &left,
        &right,
        req.ignore_whitespace,
        req.limit,
        &cancel,
    )
    .await
}

fn rev_label(rev: &str) -> String {
    if rev.eq_ignore_ascii_case("WORKTREE") {
        "Local".into()
    } else if rev.eq_ignore_ascii_case("INDEX") || rev == ":0" {
        "Staged".into()
    } else if rev.eq_ignore_ascii_case("HEAD") {
        "HEAD".into()
    } else if rev.len() > 12 {
        format!("{}…", rev.chars().take(7).collect::<String>())
    } else {
        rev.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use std::process::Command;

    fn git(cwd: &Path, args: &[&str], date: &str) -> String {
        let out = Command::new("git")
            .current_dir(cwd)
            .args(args)
            .env("GIT_AUTHOR_DATE", date)
            .env("GIT_COMMITTER_DATE", date)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap().trim().into()
    }

    fn fixture(base_date: &str, target_date: &str) -> tempfile::TempDir {
        gitx_git::ensure_windows_git_path();
        let repo = tempfile::tempdir().unwrap();
        let cwd = repo.path();
        for args in [
            vec!["init", "-b", "main"],
            vec!["config", "user.name", "QA"],
            vec!["config", "user.email", "qa@example.invalid"],
            vec!["config", "core.autocrlf", "false"],
        ] {
            git(cwd, &args, base_date);
        }
        std::fs::write(cwd.join("base.txt"), "base\n").unwrap();
        git(cwd, &["add", "base.txt"], base_date);
        git(cwd, &["commit", "-m", "base"], base_date);
        git(cwd, &["checkout", "-b", "topic"], target_date);
        std::fs::write(cwd.join("target.txt"), "target\n").unwrap();
        git(cwd, &["add", "target.txt"], target_date);
        git(cwd, &["commit", "-m", "target"], target_date);
        repo
    }

    async fn compare(cwd: &Path, left: &str, right: &str) -> DiffRefsResult {
        diff_refs_with_git(
            &gitx_git::GitRunner::new("git"),
            DiffRefsReq {
                repo_id: "fixture".into(),
                path: cwd.to_string_lossy().into(),
                left: left.into(),
                right: right.into(),
            },
        )
        .await
        .unwrap()
    }

    fn assert_target(result: DiffRefsResult, left: &str, right: &str, status: &str) {
        assert_eq!((&*result.left, &*result.right), (left, right));
        assert_eq!(result.files.len(), 1);
        assert_eq!(result.files[0].path, "target.txt");
        assert_eq!(result.files[0].status, status);
    }

    const EARLY: &str = "2025-01-01T00:00:00+00:00";
    const LATE: &str = "2025-01-02T00:00:00+00:00";

    #[tokio::test]
    async fn newer_to_older_keeps_explicit_commit_direction() {
        let repo = fixture(EARLY, LATE);
        let left = git(repo.path(), &["rev-parse", "topic"], LATE);
        let right = git(repo.path(), &["rev-parse", "main"], LATE);
        assert_target(
            compare(repo.path(), &left, &right).await,
            &left,
            &right,
            "D",
        );
    }

    #[tokio::test]
    async fn named_references_keep_their_requested_direction() {
        let repo = fixture(EARLY, LATE);
        assert_target(
            compare(repo.path(), "refs/heads/topic", "refs/heads/main").await,
            "refs/heads/topic",
            "refs/heads/main",
            "D",
        );
    }

    #[tokio::test]
    async fn author_dates_do_not_reorder_parent_to_child_comparison() {
        let repo = fixture(LATE, EARLY);
        assert_target(
            compare(repo.path(), "main", "topic").await,
            "main",
            "topic",
            "A",
        );
    }

    #[tokio::test]
    async fn equal_dates_and_forward_direction_are_preserved() {
        let repo = fixture(EARLY, EARLY);
        assert_target(
            compare(repo.path(), "main", "topic").await,
            "main",
            "topic",
            "A",
        );
        assert_target(
            compare(repo.path(), "topic", "main").await,
            "topic",
            "main",
            "D",
        );
    }

    #[tokio::test]
    async fn worktree_can_be_on_either_side() {
        let repo = fixture(EARLY, LATE);
        assert_target(
            compare(repo.path(), "main", "WORKTREE").await,
            "main",
            "WORKTREE",
            "A",
        );
        assert_target(
            compare(repo.path(), "WORKTREE", "main").await,
            "WORKTREE",
            "main",
            "D",
        );
    }
}
