use crate::state::AppState;
use gitx_core::{
    AppError, BlameResult, BlobContent, ChangedFile, CommitDetails, ErrorCode, GraphRow,
    HistoryPage, IndexStatus, JobId, JobKind, LineHistoryPage, LineHistoryQuery, LogCommit,
    LogFilters, LogLocation, LogPage, RepoId, TreeEntry,
};
use gitx_index::LogIndex;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::PathBuf;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogQueryReq {
    pub repo_id: String,
    pub path: String,
    #[serde(default)]
    pub offset: u32,
    #[serde(default = "default_limit")]
    pub limit: u32,
    #[serde(default)]
    pub filters: LogFilters,
}

fn default_limit() -> u32 {
    100
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogUsers {
    pub identities: Vec<String>,
    pub email: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn log_users(state: State<'_, AppState>, path: String) -> Result<LogUsers, AppError> {
    let git = state.git.read().await;
    let (identities, email) = git
        .log_users(&PathBuf::from(path), &CancellationToken::new())
        .await?;
    Ok(LogUsers { identities, email })
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogLocateReq {
    pub path: String,
    pub revision: String,
    #[serde(default)]
    pub filters: LogFilters,
}

#[tauri::command]
#[specta::specta]
pub async fn log_locate(
    state: State<'_, AppState>,
    req: LogLocateReq,
) -> Result<LogLocation, AppError> {
    let git = state.git.read().await;
    git.log_locate(
        &PathBuf::from(&req.path),
        &req.revision,
        &req.filters,
        &CancellationToken::new(),
    )
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogCommitDetailsReq {
    pub path: String,
    pub sha: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogChangedFilesReq {
    pub path: String,
    pub sha: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FileHistoryReq {
    pub repo_id: String,
    pub path: String,
    pub file_path: String,
    #[serde(default)]
    pub offset: u32,
    #[serde(default = "default_limit")]
    pub limit: u32,
    #[serde(default)]
    pub all_branches: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BlameReq {
    pub repo_id: String,
    #[serde(default)]
    pub job_id: Option<String>,
    pub path: String,
    pub file_path: String,
    #[serde(default)]
    pub rev: String,
    #[serde(default)]
    pub ignore_whitespace: bool,
    #[serde(default)]
    pub grouped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RevisionResolveReq {
    pub path: String,
    pub rev: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TreeListReq {
    pub path: String,
    pub rev: String,
    #[serde(default)]
    pub dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BlobReadReq {
    pub path: String,
    pub rev: String,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutPathReq {
    pub repo_id: String,
    pub path: String,
    pub rev: String,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RollbackNewFileReq {
    pub repo_id: String,
    pub path: String,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ListRefsReq {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatusReq {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IndexRebuildReq {
    pub path: String,
}

#[tauri::command]
#[specta::specta]
pub async fn log_query(state: State<'_, AppState>, req: LogQueryReq) -> Result<LogPage, AppError> {
    let cwd = PathBuf::from(&req.path);
    if !cwd.is_dir() {
        return Err(AppError::new(ErrorCode::FsError, "not a directory"));
    }
    let limit = req.limit.clamp(1, 1000);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let (raw, truncated) = git
        .log_page(&cwd, req.offset, limit, &req.filters, &cancel)
        .await?;
    // Frontend owns cross-page lane layout (`layoutCommitGraphIncremental`).
    // Skipping per-page `layout_graph` here shrinks IPC JSON and avoids duplicate
    // CPU on the response path that the UI would ignore anyway.
    let commits: Vec<LogCommit> = raw
        .into_iter()
        .map(|c| {
            let short_sha = c.sha.chars().take(7).collect();
            LogCommit {
                sha: c.sha,
                short_sha,
                parents: c.parents,
                subject: c.subject,
                author: c.author,
                author_email: c.author_email,
                author_time: c.author_time,
                refs: c.refs,
                graph: GraphRow {
                    lane: 0,
                    edges: Vec::new(),
                    color: 0,
                },
            }
        })
        .collect();
    Ok(LogPage {
        next_offset: req.offset + commits.len() as u32,
        truncated,
        commits,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn log_commit_details(
    state: State<'_, AppState>,
    req: LogCommitDetailsReq,
) -> Result<CommitDetails, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.log_commit_details(&cwd, &req.sha, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn log_changed_files(
    state: State<'_, AppState>,
    req: LogChangedFilesReq,
) -> Result<Vec<ChangedFile>, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.commit_changed_files(&cwd, &req.sha, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn file_history(
    state: State<'_, AppState>,
    req: FileHistoryReq,
) -> Result<HistoryPage, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.file_history(
        &cwd,
        &req.file_path,
        req.offset,
        req.limit.clamp(1, 500),
        req.all_branches,
        &cancel,
    )
    .await
}

#[derive(Debug, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LineHistoryReq {
    pub repo_id: String,
    pub path: String,
    pub job_id: String,
    pub query: LineHistoryQuery,
}

// Use the caller's ID before waiting on Git so leaving a tab can also
// cancel a read queued behind a settings change.
async fn history_read<T>(
    app: &tauri::AppHandle,
    state: &AppState,
    repo_id: String,
    job_id: Option<&str>,
    title: &'static str,
    read: impl AsyncFnOnce(&gitx_git::GitRunner, &CancellationToken) -> Result<T, AppError>,
) -> Result<T, AppError> {
    use tauri::Emitter;

    let id = match job_id {
        Some(id) => JobId(
            uuid::Uuid::parse_str(id)
                .map_err(|_| AppError::new(ErrorCode::InvalidArgument, "invalid history job ID"))?
                .to_string(),
        ),
        None => JobId::new(),
    };
    let job = state
        .jobs
        .start_with_id(
            id,
            JobKind::Read,
            title,
            vec![RepoId::new(repo_id)],
            true,
            true,
        )
        .await?;
    let _ = app.emit("job://started", &job.info);
    let result = tokio::select! {
        biased;
        _ = job.cancel.cancelled() => Err(AppError::new(ErrorCode::Cancelled, "history read cancelled")),
        git = state.git.read() => read(&git, &job.cancel).await,
    };
    state
        .jobs
        .finish(
            &job.info.id,
            result.is_ok(),
            result.as_ref().err().cloned(),
            None,
        )
        .await;
    let _ = app.emit("job://finished", serde_json::json!({ "id": job.info.id }));
    result
}

#[tauri::command]
#[specta::specta]
pub async fn line_history(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: LineHistoryReq,
) -> Result<LineHistoryPage, AppError> {
    history_read(
        &app,
        &state,
        req.repo_id,
        Some(&req.job_id),
        "Git log -L",
        async move |git, cancel| {
            git.line_history(&PathBuf::from(req.path), req.query, cancel)
                .await
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn blame_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: BlameReq,
) -> Result<BlameResult, AppError> {
    history_read(
        &app,
        &state,
        req.repo_id,
        req.job_id.as_deref(),
        "Git blame",
        async move |git, cancel| {
            git.read_blame(
                &PathBuf::from(req.path),
                &req.file_path,
                &req.rev,
                req.ignore_whitespace,
                req.grouped,
                cancel,
            )
            .await
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn revision_resolve(
    state: State<'_, AppState>,
    req: RevisionResolveReq,
) -> Result<String, AppError> {
    let git = state.git.read().await;
    git.resolve_revision(
        &PathBuf::from(&req.path),
        &req.rev,
        &CancellationToken::new(),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn tree_list(
    state: State<'_, AppState>,
    req: TreeListReq,
) -> Result<Vec<TreeEntry>, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.tree_list(&cwd, &req.rev, &req.dir, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn blob_read(
    state: State<'_, AppState>,
    req: BlobReadReq,
) -> Result<BlobContent, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.blob_read(&cwd, &req.rev, &req.file_path, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn checkout_path_from_rev(
    state: State<'_, AppState>,
    req: CheckoutPathReq,
) -> Result<(), AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let _permits = state
        .scheduler
        .acquire_repo_write(&git, &req.path, &cancel)
        .await?;
    git.checkout_path_from_rev(&cwd, &req.rev, &req.file_path, &cancel)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn rollback_new_file(
    state: State<'_, AppState>,
    req: RollbackNewFileReq,
) -> Result<(), AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let _permits = state
        .scheduler
        .acquire_repo_write(&git, &req.path, &cancel)
        .await?;
    git.rollback_new_file(&cwd, &req.file_path, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_refs(
    state: State<'_, AppState>,
    req: ListRefsReq,
) -> Result<Vec<String>, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    git.list_refs(&cwd, &cancel).await
}

#[tauri::command]
#[specta::specta]
pub async fn log_index_status(
    state: State<'_, AppState>,
    req: IndexStatusReq,
) -> Result<IndexStatus, AppError> {
    let settings = state.settings.read().await.clone();
    if !settings.log_indexing {
        return Ok(IndexStatus {
            enabled: false,
            ready: false,
            progress: 0.0,
            commit_count: 0,
            message: "Log indexing disabled".into(),
        });
    }
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let git_dir = match git.git_common_dir(&cwd, &cancel).await {
        Ok(p) => p,
        Err(_) => {
            return Ok(IndexStatus {
                enabled: true,
                ready: false,
                progress: 0.0,
                commit_count: 0,
                message: "Not a repository".into(),
            });
        }
    };
    let index = LogIndex::open(&git_dir)?;
    Ok(index.status())
}

#[tauri::command]
#[specta::specta]
pub async fn log_index_rebuild(
    state: State<'_, AppState>,
    req: IndexRebuildReq,
) -> Result<IndexStatus, AppError> {
    let cwd = PathBuf::from(&req.path);
    let git = state.git.read().await;
    let cancel = CancellationToken::new();
    let _permits = state
        .scheduler
        .acquire_repo_write(&git, &req.path, &cancel)
        .await?;
    let git_dir = git.git_common_dir(&cwd, &cancel).await?;
    let (raw, _) = git
        .log_page(&cwd, 0, 5000, &LogFilters::default(), &cancel)
        .await?;
    let mut index = LogIndex::open(&git_dir)?;
    index.rebuild_from_commits(raw.iter().map(|c| gitx_index::IndexCommit {
        sha: c.sha.clone(),
        parents: c.parents.clone(),
        author: c.author.clone(),
        author_email: c.author_email.clone(),
        author_time: c.author_time,
        subject: c.subject.clone(),
    }))?;
    Ok(index.status())
}
