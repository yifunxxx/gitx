use crate::state::AppState;
use gitx_core::{AppError, DiffFileResult, DiffSide, ErrorCode, IgnoreWhitespace};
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
pub struct DiffFileReq {
    pub repo_id: String,
    pub path: String,
    pub file_path: String,
    pub left: DiffSide,
    pub right: DiffSide,
    #[serde(default)]
    pub ignore_whitespace: IgnoreWhitespace,
    /// When false, omit full file texts (collapsed Diff only needs hunks).
    #[serde(default = "default_include_texts")]
    pub include_texts: bool,
}

fn default_include_texts() -> bool {
    true
}

fn side_label(side: DiffSide) -> &'static str {
    match side {
        DiffSide::Head => "HEAD",
        DiffSide::Index => "Staged",
        DiffSide::Worktree => "Local",
    }
}

fn side_rev(side: DiffSide) -> &'static str {
    match side {
        DiffSide::Head => "HEAD",
        DiffSide::Index => "INDEX",
        DiffSide::Worktree => "WORKTREE",
    }
}

#[tauri::command]
#[specta::specta]
pub async fn diff_file(
    state: State<'_, AppState>,
    req: DiffFileReq,
) -> Result<DiffFileResult, AppError> {
    let cwd = PathBuf::from(&req.path);
    if req.file_path.is_empty() {
        return Err(AppError::new(ErrorCode::FsError, "empty file path"));
    }
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let left_rev = side_rev(req.left);
    let right_rev = side_rev(req.right);
    let file_path = req.file_path.clone();

    // Parallel blob reads — independent I/O.
    let (left_bytes, right_bytes) = tokio::try_join!(
        git.read_diff_blob_at(&cwd, left_rev, &file_path, &cancel),
        git.read_diff_blob_at(&cwd, right_rev, &file_path, &cancel),
    )?;

    let sides = (req.left, req.right);
    tokio::task::spawn_blocking(move || {
        let mut result = compare_bytes(
            &req.file_path,
            sides,
            left_bytes.as_deref(),
            right_bytes.as_deref(),
            req.ignore_whitespace,
            req.include_texts,
        );
        // Line staging uses the complete diff. A filtered replacement can
        // correspond to a different set of removals in the complete edit.
        if matches!(sides, (DiffSide::Index, DiffSide::Worktree))
            && req.ignore_whitespace == IgnoreWhitespace::None
            && !result.hunks.is_empty()
        {
            result.stage_token = Some(gitx_diff::line_stage_token(
                &req.file_path,
                left_bytes.as_deref(),
                right_bytes.as_deref(),
            ));
        }
        result
    })
    .await
    .map_err(diff_join_error)
}

fn diff_join_error(error: tokio::task::JoinError) -> AppError {
    AppError::new(ErrorCode::Internal, format!("diff join: {error}"))
}

fn compare_bytes(
    path: &str,
    sides: (DiffSide, DiffSide),
    left: Option<&[u8]>,
    right: Option<&[u8]>,
    ignore_whitespace: IgnoreWhitespace,
    include_texts: bool,
) -> DiffFileResult {
    let binary = left.is_some_and(is_probably_binary) || right.is_some_and(is_probably_binary);
    let large = too_large(left) || too_large(right);
    let left_text = if binary || large {
        None
    } else {
        decode_lossy(left)
    };
    let right_text = if binary || large {
        None
    } else {
        decode_lossy(right)
    };
    let eol_mismatch = !binary
        && !large
        && texts_eol_mismatch(
            left_text.as_deref().unwrap_or(""),
            right_text.as_deref().unwrap_or(""),
        );
    let hunks = if binary || large {
        Vec::new()
    } else {
        compute_hunks(
            left_text.as_deref(),
            right_text.as_deref(),
            &DiffComputeOptions { ignore_whitespace },
        )
    };
    DiffFileResult {
        path: path.into(),
        left_label: side_label(sides.0).into(),
        right_label: side_label(sides.1).into(),
        left_text: if include_texts { left_text } else { None },
        right_text: if include_texts { right_text } else { None },
        binary,
        too_large: large,
        hunks,
        encoding: "utf-8".into(),
        eol_mismatch,
        stage_token: None,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StagingDiffReq {
    pub path: String,
    pub file_path: String,
    pub head_path: Option<String>,
    pub index_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StagingDiffResult {
    pub head_to_index: DiffFileResult,
    pub index_to_local: DiffFileResult,
}

#[tauri::command]
#[specta::specta]
pub async fn staging_diff(
    state: State<'_, AppState>,
    req: StagingDiffReq,
) -> Result<StagingDiffResult, AppError> {
    if req.file_path.is_empty() {
        return Err(AppError::new(ErrorCode::FsError, "empty file path"));
    }
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    // Read index once, so the center always describes the same content for both pairs.
    let (head, index, local) = tokio::try_join!(
        git.read_diff_blob_at(
            &cwd,
            "HEAD",
            req.head_path.as_deref().unwrap_or(&req.file_path),
            &cancel
        ),
        git.read_diff_blob_at(
            &cwd,
            "INDEX",
            req.index_path.as_deref().unwrap_or(&req.file_path),
            &cancel
        ),
        git.read_diff_blob_at(&cwd, "WORKTREE", &req.file_path, &cancel),
    )?;
    tokio::task::spawn_blocking(move || StagingDiffResult {
        head_to_index: compare_bytes(
            &req.file_path,
            (DiffSide::Head, DiffSide::Index),
            head.as_deref(),
            index.as_deref(),
            IgnoreWhitespace::default(),
            true,
        ),
        index_to_local: compare_bytes(
            &req.file_path,
            (DiffSide::Index, DiffSide::Worktree),
            index.as_deref(),
            local.as_deref(),
            IgnoreWhitespace::default(),
            true,
        ),
    })
    .await
    .map_err(diff_join_error)
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StagingBlockReq {
    pub path: String,
    pub file_path: String,
    pub block: u32,
    pub action: gitx_core::StagingBlockAction,
    pub left_text: String,
    pub right_text: String,
}

#[tauri::command]
#[specta::specta]
pub async fn staging_block(
    state: State<'_, AppState>,
    req: StagingBlockReq,
) -> Result<(), AppError> {
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let _permits = state
        .scheduler
        .acquire_repo_write(&git, &req.path, &cancel)
        .await?;
    git.apply_staging_block(
        &PathBuf::from(&req.path),
        &req.file_path,
        req.action,
        req.block,
        (&req.left_text, &req.right_text),
        &cancel,
    )
    .await
}
