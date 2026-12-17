use crate::state::AppState;
use gitx_core::{AmendCandidate, AppError, CommitResult, ErrorCode};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitCreateReq {
    pub repo_id: String,
    pub path: String,
    pub message: String,
    #[serde(default)]
    pub amend: bool,
    #[serde(default)]
    pub no_verify: bool,
    #[serde(default)]
    pub options: Option<gitx_core::CommitOptions>,
    /// Changelist / pathspec commit (#60/#66).
    #[serde(default)]
    pub paths: Option<Vec<String>>,
    /// Line-level partial commit (#66).
    #[serde(default)]
    pub partial: Option<Vec<gitx_core::PartialFileSelection>>,
    #[serde(default)]
    pub changelist_files: Option<Vec<gitx_core::ChangelistCommitFile>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HeadMessageReq {
    pub path: String,
}

#[tauri::command]
#[specta::specta]
pub async fn commit_create(
    app: AppHandle,
    state: State<'_, AppState>,
    req: CommitCreateReq,
) -> Result<CommitResult, AppError> {
    let cwd = PathBuf::from(&req.path);
    let options = req.options.unwrap_or_default();
    if !options.checks_only {
        let _ = app.emit(
            "console://line",
            serde_json::json!({
                "stream": "cmd",
                "line": if options.amend_target.is_some() {
                    "Commit: amend earlier commit and replay descendants".to_owned()
                } else {
                    format!(
                        "git commit {}{} -F <msg>",
                        if req.amend { "--amend " } else { "" },
                        if req.no_verify { "--no-verify " } else { "" }
                    )
                }
            }),
        );
    }
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let _permits = state
        .scheduler
        .acquire_repo_write(&git, &req.path, &cancel)
        .await?;
    let result = if let Some(files) = &req.changelist_files {
        if req.paths.is_some() || req.partial.is_some() {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "choose a single commit selection mode",
            ));
        }
        git.commit_changelist_with_options(
            &cwd,
            &req.message,
            req.amend,
            req.no_verify,
            files,
            &options,
            &cancel,
        )
        .await?
    } else {
        git.commit_create_with_options(
            &cwd,
            &req.message,
            req.amend,
            req.no_verify,
            req.paths.as_deref(),
            req.partial.as_deref(),
            &options,
            &cancel,
        )
        .await?
    };
    if options.checks_only {
        return Ok(result);
    }
    let _ = app.emit(
        "console://line",
        serde_json::json!({
            "stream": "stdout",
            "line": format!("[{}] {}", &result.sha[..7.min(result.sha.len())], result.subject)
        }),
    );
    Ok(result)
}

#[tauri::command]
#[specta::specta]
pub async fn commit_head_message(
    state: State<'_, AppState>,
    req: HeadMessageReq,
) -> Result<String, AppError> {
    let cwd = PathBuf::from(&req.path);
    if !cwd.is_dir() {
        return Err(AppError::new(ErrorCode::FsError, "not a directory"));
    }
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.head_message(&cwd, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn commit_amend_targets(
    state: State<'_, AppState>,
    req: HeadMessageReq,
) -> Result<Vec<AmendCandidate>, AppError> {
    let git = state.git.read().await;
    git.commit_amend_targets(&PathBuf::from(req.path), &CancellationToken::new())
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn commit_keep_prepared_amend(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    token: String,
) -> Result<CommitResult, AppError> {
    let cancel = CancellationToken::new();
    let git = state.git.read().await;
    let _permits = state
        .scheduler
        .acquire_repo_write(&git, &path, &cancel)
        .await?;
    let result = git
        .keep_prepared_amend(&PathBuf::from(path), &token, &cancel)
        .await?;
    let _ = app.emit(
        "console://line",
        serde_json::json!({
            "stream": "stdout",
            "line": format!("[{}] {}", &result.sha[..7.min(result.sha.len())], result.subject)
        }),
    );
    Ok(result)
}
